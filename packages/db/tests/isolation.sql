-- ==============================================================================
-- Cross-tenant isolation suite (the P01 gate)
--
-- Run:   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/tests/isolation.sql
-- Needs: all migrations applied (local `supabase start`, CI, or a test project).
-- Safe:  everything runs inside one transaction that is ROLLED BACK at the end.
--
-- What it does
--   A. Catalogue checks, generated from the system catalogs (a new table that is
--      not covered makes this suite fail):
--        - RLS enabled on every public table
--        - exactly four per-command policies, never `for all`
--        - org_id uuid NOT NULL + an index starting with org_id (global tables allow-listed)
--        - every security definer function pins search_path
--        - anon holds no privileges on public tables / functions
--        - every table has a seeded fixture row for org A
--   B. For EVERY table with an org_id: as org B's owner, an org A viewer and an
--      anonymous caller, try select / insert / update / delete against org A's rows.
--      Every attempt must be blocked. Positive control: org A's owner can read them.
--   C. Named rule tests (roles, last owner, plan limits, rate limit, invitations,
--      instant revocation, suspended orgs, helper functions called as the wrong org).
--
-- Any failure raises an exception, so psql exits non-zero and CI fails.
-- ==============================================================================

begin;

create schema isolation_test;
create temp table isolation_results (
  id serial primary key,
  area text not null,
  subject text not null,
  actor text not null,
  op text not null,
  ok boolean not null,
  detail text
) on commit drop;

-- Fixed identifiers -----------------------------------------------------------
create table isolation_test.ids (k text primary key, v uuid not null);
insert into isolation_test.ids values
  ('a_owner',  'a0000000-0000-0000-0000-000000000001'),
  ('a_admin',  'a0000000-0000-0000-0000-000000000002'),
  ('a_viewer', 'a0000000-0000-0000-0000-000000000003'),
  ('b_owner',  'b0000000-0000-0000-0000-000000000001'),
  ('c_user',   'c0000000-0000-0000-0000-000000000001'),
  ('d_user',   'd0000000-0000-0000-0000-000000000001');

create function isolation_test.id(p_k text) returns uuid language sql stable as $$
  select v from isolation_test.ids where k = p_k;
$$;

-- Run one statement as a given actor and report what happened ------------------
-- actor: user key from isolation_test.ids, or 'anon', or 'postgres'
create function isolation_test.try(p_actor text, p_sql text,
  out rows_affected int, out state text, out msg text)
language plpgsql as $$
declare
  v_uid uuid;
begin
  rows_affected := null; state := null; msg := null;
  if p_actor = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    set local role anon;
  elsif p_actor <> 'postgres' then
    v_uid := isolation_test.id(p_actor);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    set local role authenticated;
  end if;

  begin
    execute p_sql;
    get diagnostics rows_affected = row_count;
  exception when others then
    state := sqlstate;
    msg := sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
end;
$$;

-- Scalar helper: run a select returning one integer as an actor
create function isolation_test.count_as(p_actor text, p_sql text) returns int
language plpgsql as $$
declare
  v_uid uuid;
  v_n int;
begin
  if p_actor = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    set local role anon;
  else
    v_uid := isolation_test.id(p_actor);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    set local role authenticated;
  end if;
  begin
    execute p_sql into v_n;
  exception when others then
    reset role;
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claim.role', '', true);
    return -1; -- error (e.g. permission denied)
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return v_n;
end;
$$;

create function isolation_test.email_of(p_notification uuid) returns text language sql stable as $$
  select p.email from public.notifications n join public.profiles p on p.id = n.user_id where n.id = p_notification;
$$;

create function isolation_test.record(p_area text, p_subject text, p_actor text,
  p_op text, p_ok boolean, p_detail text default null) returns void
language sql as $$
  insert into isolation_results (area, subject, actor, op, ok, detail)
  values (p_area, p_subject, p_actor, p_op, coalesce(p_ok, false), p_detail);  -- NULL means "did not behave as required"
$$;

-- ==============================================================================
-- SEED: users, organizations (through the real RPC), members, fixtures
-- ==============================================================================
do $$
declare
  v_k text;
  v_org_a uuid; v_org_b uuid;
  v_brand_a uuid; v_brand_b uuid;
  v_feature text;
  r record;
begin
  -- auth users (profiles are created by the on_auth_user_created trigger)
  for v_k in select k from isolation_test.ids loop
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                            email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                            created_at, updated_at)
    values (isolation_test.id(v_k), '00000000-0000-0000-0000-000000000000',
            'authenticated', 'authenticated', v_k || '@isolation.test', '',
            now(), '{}'::jsonb, '{}'::jsonb, now(), now());
  end loop;

  -- orgs are created through create_organization, exactly like production
  select * into r from isolation_test.try('a_owner', $q$select public.create_organization('Org A','iso-org-a')$q$);
  if r.state is not null then raise exception 'seed failed (org A): %', r.msg; end if;
  select * into r from isolation_test.try('b_owner', $q$select public.create_organization('Org B','iso-org-b')$q$);
  if r.state is not null then raise exception 'seed failed (org B): %', r.msg; end if;

  select id into v_org_a from public.organizations where slug = 'iso-org-a';
  select id into v_org_b from public.organizations where slug = 'iso-org-b';
  select id into v_brand_a from public.brands where org_id = v_org_a limit 1;
  select id into v_brand_b from public.brands where org_id = v_org_b limit 1;

  insert into isolation_test.ids values ('org_a', v_org_a), ('org_b', v_org_b),
                                        ('brand_a', v_brand_a), ('brand_b', v_brand_b);

  -- extra members of org A (seeded as superuser, mirroring accept_invitation)
  insert into public.memberships (org_id, user_id, role) values
    (v_org_a, isolation_test.id('a_admin'), 'admin'),
    (v_org_a, isolation_test.id('a_viewer'), 'viewer');
  foreach v_feature in array array['brand','strategy','studio','review','publishing','team'] loop
    insert into public.feature_access (org_id, user_id, feature, level) values
      (v_org_a, isolation_test.id('a_admin'), v_feature, 'full'),
      (v_org_a, isolation_test.id('a_viewer'), v_feature, 'view');
  end loop;

  -- fixtures: one row per table for org A and org B
  insert into public.brand_profiles (org_id, brand_id, tagline) values
    (v_org_a, v_brand_a, 'A tagline'), (v_org_b, v_brand_b, 'B tagline');
  insert into public.brand_kits (org_id, brand_id) values
    (v_org_a, v_brand_a), (v_org_b, v_brand_b);
  insert into public.brand_voice (org_id, brand_id, banned_words) values
    (v_org_a, v_brand_a, array['secret-a']), (v_org_b, v_brand_b, array['secret-b']);
  insert into public.brand_facts (org_id, brand_id, statement) values
    (v_org_a, v_brand_a, 'Org A confidential fact'), (v_org_b, v_brand_b, 'Org B confidential fact');
  insert into public.brand_pillars (org_id, brand_id, name) values
    (v_org_a, v_brand_a, 'Pillar A'), (v_org_b, v_brand_b, 'Pillar B');
  insert into public.competitors (org_id, brand_id, name) values
    (v_org_a, v_brand_a, 'Competitor A'), (v_org_b, v_brand_b, 'Competitor B');
  insert into public.invitations (org_id, email, role, token_hash, invited_by) values
    (v_org_a, 'pending@isolation.test', 'viewer', repeat('1', 64), isolation_test.id('a_owner')),
    (v_org_b, 'pending@isolation.test', 'viewer', repeat('2', 64), isolation_test.id('b_owner'));

  -- P04 fixtures
  insert into public.credit_ledger (org_id, kind, amount, ref) values
    (v_org_a, 'grant', 100, 'fixture'), (v_org_b, 'grant', 100, 'fixture');
  insert into public.jobs (org_id, brand_id, kind, status, created_by) values
    (v_org_a, v_brand_a, 'dummy', 'done', isolation_test.id('a_owner')),
    (v_org_b, v_brand_b, 'dummy', 'done', isolation_test.id('b_owner'));
  insert into public.ai_usage (org_id, user_id, model, units, cost_usd, credits) values
    (v_org_a, isolation_test.id('a_owner'), 'fake-model', 10, 0.01, 1),
    (v_org_b, isolation_test.id('b_owner'), 'fake-model', 10, 0.01, 1);
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes, created_by) values
    (v_org_a, v_brand_a, 'org/a/brand/a/logo/fixture.png', 'logo', 'image/png', 1000, isolation_test.id('a_owner')),
    (v_org_b, v_brand_b, 'org/b/brand/b/logo/fixture.png', 'logo', 'image/png', 1000, isolation_test.id('b_owner'));
end;
$$;

-- P05 fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a'); v_brand_b uuid := isolation_test.id('brand_b');
  v_acct_a uuid; v_acct_b uuid; v_post_a uuid; v_post_b uuid;
begin
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name, connected_by)
    values (v_org_a, v_brand_a, 'fake', 'acct-a-1', 'instagram', 'Org A IG', isolation_test.id('a_owner')) returning id into v_acct_a;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name, connected_by)
    values (v_org_b, v_brand_b, 'fake', 'acct-b-1', 'instagram', 'Org B IG', isolation_test.id('b_owner')) returning id into v_acct_b;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, created_by)
    values (v_org_a, v_brand_a, v_acct_a, 'Org A secret caption', 'draft', isolation_test.id('a_owner')) returning id into v_post_a;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, created_by)
    values (v_org_b, v_brand_b, v_acct_b, 'Org B secret caption', 'draft', isolation_test.id('b_owner')) returning id into v_post_b;
  insert into public.publish_attempts (org_id, post_id, attempt_no, outcome) values (v_org_a, v_post_a, 1, 'failed'), (v_org_b, v_post_b, 1, 'failed');
  insert into public.post_edits (org_id, post_id, edited_by, old_caption, new_caption) values
    (v_org_a, v_post_a, isolation_test.id('a_owner'), 'old a', 'new a'), (v_org_b, v_post_b, isolation_test.id('b_owner'), 'old b', 'new b');
  insert into public.social_connect_states (org_id, brand_id, user_id, state_hash, expires_at) values
    (v_org_a, v_brand_a, isolation_test.id('a_owner'), repeat('a', 64), now() + interval '10 minutes'),
    (v_org_b, v_brand_b, isolation_test.id('b_owner'), repeat('b', 64), now() + interval '10 minutes');
  insert into isolation_test.ids values ('acct_a', v_acct_a), ('post_a', v_post_a);
  -- A pending Meta "pick your Page" step in each workspace (the matrix needs a fixture per table).
  perform public.meta_pending_create(v_org_a, isolation_test.id('a_owner'), v_brand_a, 'facebook', 'fixture-meta-token-a');
  perform public.meta_pending_create(v_org_b, isolation_test.id('b_owner'), v_brand_b, 'instagram', 'fixture-meta-token-b');
  -- Encrypted logins for the direct providers (server-only table; one per workspace so the catalogue has a fixture).
  perform public.social_credentials_save(v_acct_a, 'fixture-access-a', 'fixture-refresh-a', now() + interval '1 hour', array['scope-a'], true);
  perform public.social_credentials_save(v_acct_b, 'fixture-access-b', null, now() + interval '1 hour', array['scope-b'], true);
end;
$$;

-- P09 (analytics) fixtures
do $$
declare
  v_org uuid; v_brand uuid; v_acct uuid; v_post uuid; v_k text;
begin
  foreach v_k in array array['a','b'] loop
    v_org := isolation_test.id('org_' || v_k); v_brand := isolation_test.id('brand_' || v_k);
    select id into v_acct from public.social_accounts where org_id = v_org order by created_at limit 1;
    insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
      values (v_org, v_brand, v_acct, 'analytics fixture ' || v_k, 'published', 'fixture-metrics-' || v_k, now()) returning id into v_post;
    insert into public.post_analytics (org_id, brand_id, social_account_id, scheduled_post_id, provider_post_id, platform, published_at, likes, engagement)
      values (v_org, v_brand, v_acct, v_post, 'fixture-metrics-' || v_k, 'instagram', now(), 1, 1);
    insert into public.analytics_sync_state (social_account_id, org_id, brand_id, status, next_sync_at)
      values (v_acct, v_org, v_brand, 'ok', now() + interval '1 day');
  end loop;
end;
$$;

-- P09 (comment automations and leads) fixtures
do $$
declare
  v_org uuid; v_brand uuid; v_post record; v_auto uuid; v_k text;
begin
  foreach v_k in array array['a','b'] loop
    v_org := isolation_test.id('org_' || v_k); v_brand := isolation_test.id('brand_' || v_k);
    select id, social_account_id into v_post from public.scheduled_posts where org_id = v_org and provider_post_id = 'fixture-metrics-' || v_k;
    insert into public.comment_automations (org_id, scheduled_post_id, keywords, message)
      values (v_org, v_post.id, array['guide'], 'Org ' || v_k || ' secret message') returning id into v_auto;
    insert into public.leads (org_id, brand_id, social_account_id, automation_id, scheduled_post_id, provider_post_id, provider_comment_id,
                              commenter_id, commenter_username, comment_text, matched_keyword, commented_at, dm_status)
      values (v_org, v_brand, v_post.social_account_id, v_auto, v_post.id, 'fixture-metrics-' || v_k, 'fixture-comment-' || v_k,
              'fixture-person-' || v_k, 'fixture_' || v_k, 'guide please', 'guide', now(), 'sent');
    insert into public.automation_events (org_id, brand_id, social_account_id, provider_comment_id)
      values (v_org, v_brand, v_post.social_account_id, 'fixture-comment-' || v_k);
  end loop;
end;
$$;

-- P10 (billing) fixtures
do $$
declare
  v_org uuid; v_k text;
begin
  foreach v_k in array array['a','b'] loop
    v_org := isolation_test.id('org_' || v_k);
    insert into public.subscriptions (org_id, provider, provider_subscription_id, plan_id, billing_interval, status, current_period_start, current_period_end, last_event_at)
      values (v_org, 'razorpay', 'sub_fixture_' || v_k, 'pro', 'monthly', 'active', now(), now() + interval '30 days', now());
    insert into public.billing_events (org_id, provider, event_id, event_type, provider_subscription_id, status, event_at, outcome)
      values (v_org, 'razorpay', 'evt_fixture_' || v_k, 'activated', 'sub_fixture_' || v_k, 'active', now(), 'applied');
    insert into public.invoices (org_id, provider, provider_invoice_id, provider_subscription_id, amount_minor, currency, status)
      values (v_org, 'razorpay', 'inv_fixture_' || v_k, 'sub_fixture_' || v_k, 1199900, 'INR', 'paid');
  end loop;
end;
$$;

-- P06 fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a'); v_brand_b uuid := isolation_test.id('brand_b');
  v_run_a uuid; v_run_b uuid; v_sig_a uuid; v_sig_b uuid; v_strat_a uuid; v_strat_b uuid; v_cand_a uuid;
begin
  insert into public.intelligence_reports (org_id, brand_id, status, sections)
    values (v_org_a, v_brand_a, 'completed', '{"website":"Org A secret analysis"}'), (v_org_b, v_brand_b, 'completed', '{"website":"Org B secret analysis"}');
  insert into public.trend_runs (org_id, brand_id, status) values (v_org_a, v_brand_a, 'completed') returning id into v_run_a;
  insert into public.trend_runs (org_id, brand_id, status) values (v_org_b, v_brand_b, 'completed') returning id into v_run_b;
  insert into public.trend_signals (org_id, brand_id, run_id, source, topic, relevance_score) values (v_org_a, v_brand_a, v_run_a, 'Reddit', 'Org A secret topic', 80) returning id into v_sig_a;
  insert into public.trend_signals (org_id, brand_id, run_id, source, topic, relevance_score) values (v_org_b, v_brand_b, v_run_b, 'Reddit', 'Org B secret topic', 70) returning id into v_sig_b;
  insert into public.strategies (org_id, brand_id, status, scope, ai_summary) values (v_org_a, v_brand_a, 'completed', 'week', 'Org A secret strategy') returning id into v_strat_a;
  insert into public.strategies (org_id, brand_id, status, scope, ai_summary) values (v_org_b, v_brand_b, 'completed', 'week', 'Org B secret strategy') returning id into v_strat_b;
  insert into public.strategy_signals (org_id, strategy_id, signal_id) values (v_org_a, v_strat_a, v_sig_a), (v_org_b, v_strat_b, v_sig_b);
  update public.strategies set content_calendar = jsonb_build_array(jsonb_build_object('title', ai_summary, 'platform', 'instagram', 'content_type', 'post', 'scheduled_date', '2027-01-01')) where id in (v_strat_a, v_strat_b);
  insert into public.competitor_candidates (org_id, brand_id, name, website_url, reason) values (v_org_a, v_brand_a, 'Candidate A Inc', 'https://candidate-a.example', 'Sells the same thing') returning id into v_cand_a;
  insert into public.competitor_candidates (org_id, brand_id, name, website_url, reason) values (v_org_b, v_brand_b, 'Candidate B Inc', 'https://candidate-b.example', 'Sells the same thing');
  insert into isolation_test.ids values ('sig_a', v_sig_a), ('sig_b', v_sig_b), ('strat_a', v_strat_a), ('strat_b', v_strat_b), ('cand_a', v_cand_a);
end;
$$;

-- P06b (Trend Alerts) fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a'); v_brand_b uuid := isolation_test.id('brand_b');
  v_w_a uuid; v_w_b uuid; v_run_a uuid; v_run_b uuid; v_ev_a uuid; v_ev_b uuid; v_rule_a uuid; v_rule_b uuid;
begin
  insert into public.trend_watches (org_id, brand_id, name, keywords, sources, created_by, status)
    values (v_org_a, v_brand_a, 'Org A watch', array['robots'], array['Google News'], isolation_test.id('a_owner'), 'paused') returning id into v_w_a;
  insert into public.trend_watches (org_id, brand_id, name, keywords, sources, created_by, status)
    values (v_org_b, v_brand_b, 'Org B watch', array['robots'], array['Google News'], isolation_test.id('b_owner'), 'paused') returning id into v_w_b;
  insert into public.trend_watch_runs (org_id, watch_id, status, trigger) values (v_org_a, v_w_a, 'done', 'manual') returning id into v_run_a;
  insert into public.trend_watch_runs (org_id, watch_id, status, trigger) values (v_org_b, v_w_b, 'done', 'manual') returning id into v_run_b;
  insert into public.trend_mentions (org_id, watch_id, run_id, source, title, url, url_hash) values
    (v_org_a, v_w_a, v_run_a, 'Google News', 'Org A secret headline', 'https://a.example/1', repeat('a', 64)),
    (v_org_b, v_w_b, v_run_b, 'Google News', 'Org B secret headline', 'https://b.example/1', repeat('b', 64));
  insert into public.trend_events (org_id, brand_id, watch_id, title, summary, relevance_score, sentiment, importance, topic)
    values (v_org_a, v_brand_a, v_w_a, 'Org A secret story', 'summary', 80, 'neutral', 'medium', 'robots') returning id into v_ev_a;
  insert into public.trend_events (org_id, brand_id, watch_id, title, summary, relevance_score, sentiment, importance, topic)
    values (v_org_b, v_brand_b, v_w_b, 'Org B secret story', 'summary', 80, 'neutral', 'medium', 'robots') returning id into v_ev_b;
  insert into public.trend_stats_daily (org_id, watch_id, day, mention_count) values (v_org_a, v_w_a, current_date, 3), (v_org_b, v_w_b, current_date, 3);
  insert into public.trend_rules (org_id, watch_id, name, channel) values (v_org_a, v_w_a, 'Org A rule', 'in_app') returning id into v_rule_a;
  insert into public.trend_rules (org_id, watch_id, name, channel) values (v_org_b, v_w_b, 'Org B rule', 'in_app') returning id into v_rule_b;
  insert into public.trend_deliveries (org_id, event_id, rule_id, channel, status) values (v_org_a, v_ev_a, v_rule_a, 'in_app', 'sent'), (v_org_b, v_ev_b, v_rule_b, 'in_app', 'sent');
  insert into public.notifications (org_id, user_id, type, title, body) values
    (v_org_a, isolation_test.id('a_owner'), 'trend_alert', 'Org A secret notice', 'body'),
    (v_org_b, isolation_test.id('b_owner'), 'trend_alert', 'Org B secret notice', 'body');
  insert into isolation_test.ids values ('watch_a', v_w_a), ('watch_b', v_w_b), ('event_a', v_ev_a), ('rule_a', v_rule_a), ('wrun_a', v_run_a);
end;
$$;

-- P07a (content studio) fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a'); v_brand_b uuid := isolation_test.id('brand_b');
  v_sj_a uuid; v_sj_b uuid; v_ci_a uuid; v_ci_b uuid;
begin
  insert into public.studio_jobs (org_id, brand_id, status, topic, platform, aspect_ratio, style_id, model, image_prompt, outputs)
    values (v_org_a, v_brand_a, 'done', 'Org A secret topic', 'instagram', '4:5', 'editorial-photo', 'gpt-image-1-mini', 'Org A secret prompt',
      jsonb_build_array(jsonb_build_object('path', 'org/' || v_org_a || '/brand/x/studio/a.jpg', 'thumb_path', 'org/' || v_org_a || '/brand/x/studio/a-thumb.jpg', 'width', 1024, 'height', 1280, 'stamped', true)))
    returning id into v_sj_a;
  insert into public.studio_jobs (org_id, brand_id, status, topic, platform, aspect_ratio, style_id, model, image_prompt)
    values (v_org_b, v_brand_b, 'done', 'Org B secret topic', 'instagram', '4:5', 'editorial-photo', 'gpt-image-1-mini', 'Org B secret prompt')
    returning id into v_sj_b;
  insert into public.content_items (org_id, brand_id, type, status, title, body) values (v_org_a, v_brand_a, 'image', 'ready', 'Org A secret post', 'body') returning id into v_ci_a;
  insert into public.content_items (org_id, brand_id, type, status, title, body) values (v_org_b, v_brand_b, 'image', 'ready', 'Org B secret post', 'body') returning id into v_ci_b;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values
    (v_org_a, v_ci_a, 0, 'image', 'org/' || v_org_a || '/brand/x/a.jpg'),
    (v_org_b, v_ci_b, 0, 'image', 'org/' || v_org_b || '/brand/x/b.jpg');
  insert into public.style_presets (org_id, style_key, label, direction) values
    (v_org_a, 'org-a-look', 'Org A secret look', 'Org A secret direction'),
    (v_org_b, 'org-b-look', 'Org B secret look', 'Org B secret direction');
  insert into isolation_test.ids values ('studio_a', v_sj_a), ('studio_b', v_sj_b), ('content_a', v_ci_a);
end;
$$;

-- P07a batch fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a'); v_brand_b uuid := isolation_test.id('brand_b');
begin
  insert into public.content_batches (org_id, brand_id, mode, style_id, model, item_count) values
    (v_org_a, v_brand_a, 'images', 'editorial-photo', 'gpt-image-1-mini', 3),
    (v_org_b, v_brand_b, 'images', 'editorial-photo', 'gpt-image-1-mini', 3);
end;
$$;

-- Plan run fixtures
do $$
declare
  v_o text; v_s uuid; v_p uuid; v_r uuid;
begin
  foreach v_o in array array['a', 'b'] loop
    insert into public.strategies (org_id, brand_id, status, scope, content_calendar) values (isolation_test.id('org_' || v_o), isolation_test.id('brand_' || v_o), 'completed', 'day', '[{"title":"Secret plan","platform":"x"}]') returning id into v_s;
    select id into v_p from public.plan_posts where strategy_id = v_s;
    insert into public.plan_runs (org_id, brand_id, strategy_id, status, style_id, model) values (isolation_test.id('org_' || v_o), isolation_test.id('brand_' || v_o), v_s, 'done', 'editorial-photo', 'm') returning id into v_r;
    insert into public.plan_run_posts (org_id, run_id, plan_post_id, kind, platform, aspect_ratio, make_on, credits, state) values (isolation_test.id('org_' || v_o), v_r, v_p, 'picture', 'x', '1:1', current_date, 7, 'failed');
    insert into public.plan_repeats (org_id, brand_id, status, scope, next_start, start_day, plan_credits, monthly_limit) values (isolation_test.id('org_' || v_o), isolation_test.id('brand_' || v_o), 'off', 'week', current_date, 1, 5, 50) returning id into v_r;
    insert into public.plan_repeat_runs (org_id, repeat_id, starts_on, state, message) values (isolation_test.id('org_' || v_o), v_r, current_date, 'skipped', 'Secret reason');
    insert into public.plan_builds (org_id, brand_id, want_report, want_trends, want_plan, starts_on, state, message) values (isolation_test.id('org_' || v_o), isolation_test.id('brand_' || v_o), true, true, true, current_date, 'failed', 'Secret reason');
    insert into public.create_drafts (org_id, brand_id, status, ask, platforms, formats, ideas) values (isolation_test.id('org_' || v_o), isolation_test.id('brand_' || v_o), 'ready', 'Secret ask', '{x}', '{picture}', '[{"format":"picture","title":"Secret idea"}]');
    insert into public.brand_lessons (org_id, brand_id, lesson, source) values (isolation_test.id('org_' || v_o), isolation_test.id('brand_' || v_o), 'Secret taste', 'added');
  end loop;
end;
$$;

-- P07b (Carousel Studio) fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a'); v_brand_b uuid := isolation_test.id('brand_b');
  v_c_a uuid; v_c_b uuid;
begin
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, outline)
    values (v_org_a, v_brand_a, 'draft_ready', 'Org A secret carousel', 'instagram', '[{"type":"cover","headline":"A"},{"type":"step","heading":"B","items":[{"heading":"b"}]},{"type":"cta","headline":"C","action":"Go"}]') returning id into v_c_a;
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, outline)
    values (v_org_b, v_brand_b, 'draft_ready', 'Org B secret carousel', 'instagram', '[{"type":"cover","headline":"A"},{"type":"step","heading":"B","items":[{"heading":"b"}]},{"type":"cta","headline":"C","action":"Go"}]') returning id into v_c_b;
  insert into isolation_test.ids values ('carousel_a', v_c_a), ('carousel_b', v_c_b);
end;
$$;

-- P07c (Video Studio) fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a'); v_brand_b uuid := isolation_test.id('brand_b');
  v_v_a uuid; v_v_b uuid;
begin
  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots)
    values (v_org_a, v_brand_a, 'draft_ready', 'clips', 'problem-fix', 'Org A secret video', 'instagram', 'gemini-omni-1.2-flash', '720p', '[]') returning id into v_v_a;
  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots)
    values (v_org_b, v_brand_b, 'draft_ready', 'clips', 'problem-fix', 'Org B secret video', 'instagram', 'gemini-omni-1.2-flash', '720p', '[]') returning id into v_v_b;
  insert into isolation_test.ids values ('video_a', v_v_a), ('video_b', v_v_b);
end;
$$;

-- P08 (review, comments, notification preferences) fixtures
do $$
declare
  v_org_a uuid := isolation_test.id('org_a'); v_org_b uuid := isolation_test.id('org_b');
  v_ci_a uuid := isolation_test.id('content_a'); v_ci_b uuid;
begin
  select id into v_ci_b from public.content_items where org_id = v_org_b limit 1;
  insert into public.review_requests (org_id, content_item_id, submitted_by, status) values
    (v_org_a, v_ci_a, isolation_test.id('a_owner'), 'cancelled'),
    (v_org_b, v_ci_b, isolation_test.id('b_owner'), 'cancelled');
  insert into public.content_comments (org_id, content_item_id, author_id, body) values
    (v_org_a, v_ci_a, isolation_test.id('a_owner'), 'Org A secret comment'),
    (v_org_b, v_ci_b, isolation_test.id('b_owner'), 'Org B secret comment');
  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note) values
    (v_org_a, v_ci_a, isolation_test.id('a_owner'), 'comment', 'Org A secret activity'),
    (v_org_b, v_ci_b, isolation_test.id('b_owner'), 'comment', 'Org B secret activity');
  insert into public.content_attachments (org_id, content_item_id, path, name, content_type, size_bytes, uploaded_by) values
    (v_org_a, v_ci_a, 'org/' || v_org_a || '/review/secret-a.pdf', 'secret-a.pdf', 'application/pdf', 1000, isolation_test.id('a_owner')),
    (v_org_b, v_ci_b, 'org/' || v_org_b || '/review/secret-b.pdf', 'secret-b.pdf', 'application/pdf', 1000, isolation_test.id('b_owner'));
  insert into public.notification_prefs (org_id, user_id, type, in_app, email) values
    (v_org_a, isolation_test.id('a_owner'), 'mentioned', true, false),
    (v_org_b, isolation_test.id('b_owner'), 'mentioned', true, false);
end;
$$;

-- Blog fixtures
insert into public.blog_posts (org_id, brand_id, title, slug) values
  (isolation_test.id('org_a'), isolation_test.id('brand_a'), 'Org A secret blog', 'org-a-secret'),
  (isolation_test.id('org_b'), isolation_test.id('brand_b'), 'Org B secret blog', 'org-b-secret');
select public.blog_site_save(isolation_test.id('org_' || x), isolation_test.id('brand_' || x), null, 'wordpress', 'https://' || x || '.example', 'Site ' || x,
  'https://' || x || '.example/wp-json/', 'https://' || x || '.example/wp-admin/', 'Maya', 'maya', 'fixture-site-' || x)
from unnest(array['a', 'b']) as x;
insert into public.blog_publications (org_id, brand_id, post_id, site_id)
  select b.org_id, b.brand_id, b.id, s.id from public.blog_posts b join public.blog_sites s on s.brand_id = b.brand_id;

-- Team board fixtures (written as the database owner; people can only write through the board functions)
insert into public.board_counters (org_id, last_number) values (isolation_test.id('org_a'), 1), (isolation_test.id('org_b'), 1);
insert into public.tickets (org_id, number, title, position)
  select isolation_test.id('org_' || x), 1, 'Org ' || x || ' secret task', 1000 from unnest(array['a', 'b']) as x;
insert into public.ticket_comments (org_id, ticket_id, body) select t.org_id, t.id, 'secret comment' from public.tickets t;
insert into public.ticket_activity (org_id, ticket_id, action) select t.org_id, t.id, 'created' from public.tickets t;
insert into public.ticket_attachments (org_id, ticket_id, link_url, name) select t.org_id, t.id, 'https://example.com/secret', 'secret link' from public.tickets t;
insert into public.ticket_time (org_id, ticket_id, minutes, day, note) select t.org_id, t.id, 30, current_date, 'secret note' from public.tickets t;
insert into public.ticket_versions (org_id, ticket_id, number, note) select t.org_id, t.id, 1, 'secret version' from public.tickets t;
insert into public.content_media_history (org_id, content_item_id, number, position, kind, path) select c.org_id, c.id, 1, 0, 'image', 'org/' || c.org_id || '/earlier.jpg' from public.content_items c;
insert into public.tickets (org_id, number, title, position, parent_id)
  select t.org_id, 900, 'secret subtask', 2000, t.id from public.tickets t;

-- Analytics insights fixtures
insert into public.analytics_insights (org_id, brand_id, posts_analyzed, period_from, period_to, content)
  select isolation_test.id('org_' || x), isolation_test.id('brand_' || x), 12, now() - interval '90 days', now(), '{"summary":"secret advice"}' from unnest(array['a', 'b']) as x;

-- Workspace data: an export row per workspace (the catalogue needs one per table)
insert into public.data_exports (org_id) values (isolation_test.id('org_a')), (isolation_test.id('org_b'));

-- Help assistant: a chat and a request per workspace, belonging to that workspace's owner
insert into public.support_conversations (id, org_id, user_id)
  select ('5c000000-0000-0000-0000-00000000000' || case x when 'a' then '1' else '2' end)::uuid, isolation_test.id('org_' || x), isolation_test.id(x || '_owner') from unnest(array['a', 'b']) as x;
insert into public.support_messages (org_id, conversation_id, user_id, role, body)
  select c.org_id, c.id, c.user_id, 'user', 'secret question' from public.support_conversations c;
insert into public.support_requests (org_id, user_id, kind, email, message)
  select isolation_test.id('org_' || x), isolation_test.id(x || '_owner'), 'contact', 'secret@isolation.test', 'secret request' from unnest(array['a', 'b']) as x;

-- Custom roles and teams: one of each per workspace
insert into public.custom_roles (org_id, name, base_role, levels)
  select isolation_test.id('org_' || x), 'Org ' || x || ' secret role', 'editor', '{"studio":"full"}'::jsonb from unnest(array['a', 'b']) as x;
insert into public.teams (org_id, name) select isolation_test.id('org_' || x), 'Org ' || x || ' secret team' from unnest(array['a', 'b']) as x;
insert into public.team_members (org_id, team_id, user_id)
  select t.org_id, t.id, m.user_id from public.teams t join public.memberships m on m.org_id = t.org_id and m.role = 'owner';

insert into public.approval_steps (org_id, position, name)
  select isolation_test.id('org_' || x), 1, 'Org ' || x || ' secret step' from unnest(array['a', 'b']) as x;

insert into public.projects (org_id, brand_id, name)
  select isolation_test.id('org_' || x), isolation_test.id('brand_' || x), 'Org ' || x || ' secret project' from unnest(array['a', 'b']) as x;

-- Ask AI: a chat with a question and a file, and the model choice, per workspace (owned by that workspace's owner)
insert into public.ai_chats (id, org_id, user_id, title, model, level)
  select ('a1000000-0000-0000-0000-00000000000' || case x when 'a' then '1' else '2' end)::uuid, isolation_test.id('org_' || x), isolation_test.id(x || '_owner'), 'secret chat', 'gpt-6-luna', 'low' from unnest(array['a', 'b']) as x;
insert into public.ai_chat_messages (org_id, chat_id, user_id, role, body)
  select c.org_id, c.id, c.user_id, 'user', 'secret question' from public.ai_chats c;
insert into public.ai_chat_files (org_id, chat_id, message_id, user_id, path, name, content_type, size_bytes)
  select m.org_id, m.chat_id, m.id, m.user_id, 'org/' || m.org_id || '/brand/none/chat-file/fixture.png', 'secret.png', 'image/png', 10 from public.ai_chat_messages m;
insert into public.ai_chat_settings (org_id) select isolation_test.id('org_' || x) from unnest(array['a', 'b']) as x;

-- Other AI apps: one connected by each workspace's owner, with a key
insert into public.ai_app_connections (org_id, user_id, client_id, app_name, app_host, rights, connected_at)
  select isolation_test.id('org_' || x), isolation_test.id(x || '_owner'), 'https://secret.test/app', 'Org ' || x || ' secret app', 'secret.test', 'look', now() from unnest(array['a', 'b']) as x;
insert into public.ai_app_tokens (org_id, connection_id, kind, hash, expires_at)
  select c.org_id, c.id, 'access', md5(c.id::text) || md5(c.org_id::text), now() + interval '1 hour' from public.ai_app_connections c;

-- Saved Board views: one of each workspace owner's
insert into public.board_views (org_id, user_id, name, settings)
  select isolation_test.id('org_' || x), isolation_test.id(x || '_owner'), 'secret view', '{}'::jsonb from unnest(array['a', 'b']) as x;

-- Client View: one client of each workspace, shown its project
insert into public.client_people (org_id, email, name)
  select isolation_test.id('org_' || x), 'client-' || x || '@secret.test', 'Org ' || x || ' secret client' from unnest(array['a', 'b']) as x;
insert into public.client_projects (org_id, client_id, project_id)
  select c.org_id, c.id, p.id from public.client_people c join lateral (select id from public.projects where org_id = c.org_id limit 1) p on true;
insert into public.ai_chat_actions (org_id, chat_id, message_id, user_id, kind, params, show)
  select m.org_id, m.chat_id, m.id, m.user_id, 'create_task', '{}'::jsonb, '{}'::jsonb from public.ai_chat_messages m;

-- Task rules: each workspace's switches, and one reminder that was sent
insert into public.task_rules (org_id) select isolation_test.id('org_' || x) from unnest(array['a', 'b']) as x;
insert into public.task_rule_runs (org_id, rule, ticket_id, day)
  select distinct on (t.org_id) t.org_id, 'overdue', t.id, current_date from public.tickets t
  where t.org_id in (isolation_test.id('org_a'), isolation_test.id('org_b'));

-- ==============================================================================
-- A. CATALOGUE CHECKS
-- ==============================================================================
do $$
declare
  r record;
  v_n int;
  -- tables without org_id on purpose (documented)
  v_global text[] := array['profiles','plan_limits','plans','organizations','ai_cost_table','webhook_receipts','system_heartbeats'];
  -- org_id nullable on purpose (audit trail survives org deletion)
  v_nullable_ok text[] := array['audit_log'];
begin
  for r in
    select c.oid, c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  loop
    -- 1. RLS enabled
    perform isolation_test.record('catalogue', r.relname, '-', 'rls enabled', r.relrowsecurity);

    -- 2. exactly the four per-command policies, never `for all`
    select count(*) into v_n from pg_policy p
      where p.polrelid = r.oid and p.polcmd = '*';
    perform isolation_test.record('catalogue', r.relname, '-', 'no for-all policy', v_n = 0,
      case when v_n > 0 then v_n || ' policy(ies) use FOR ALL' end);
    select count(distinct p.polcmd) into v_n from pg_policy p
      where p.polrelid = r.oid and p.polcmd in ('r','a','w','d');
    perform isolation_test.record('catalogue', r.relname, '-', 'four per-command policies', v_n = 4,
      'found ' || v_n || ' of 4 commands');

    -- 3. org_id uuid not null + index starting with org_id
    if r.relname <> all (v_global) then
      select count(*) into v_n from pg_attribute a
        where a.attrelid = r.oid and a.attname = 'org_id'
          and (a.attnotnull or r.relname = any (v_nullable_ok))
          and a.atttypid = 'uuid'::regtype and not a.attisdropped;
      perform isolation_test.record('catalogue', r.relname, '-', 'org_id uuid not null', v_n = 1);
      select count(*) into v_n from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indrelid = r.oid and a.attname = 'org_id';
      perform isolation_test.record('catalogue', r.relname, '-', 'index starts with org_id', v_n >= 1);

      -- 6. fixture exists for org A (otherwise the table is not really tested)
      execute format('select count(*) from public.%I where org_id = %L', r.relname, isolation_test.id('org_a')) into v_n;
      perform isolation_test.record('catalogue', r.relname, '-', 'fixture row for org A', v_n >= 1,
        case when v_n = 0 then 'add a fixture for this table to isolation.sql' end);
    end if;

    -- 5a. anon has no table privileges
    perform isolation_test.record('catalogue', r.relname, 'anon', 'no table privileges',
      not has_any_column_privilege('anon', r.oid, 'select,insert,update,references')
      and not has_table_privilege('anon', r.oid, 'delete,truncate,trigger'));
  end loop;

  -- 4. security definer functions pin search_path; 5b. anon cannot execute them
  for r in
    select p.oid, n.nspname || '.' || p.proname as fname, p.proconfig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and p.prosecdef
  loop
    perform isolation_test.record('catalogue', r.fname, '-', 'search_path pinned',
      exists (select 1 from unnest(coalesce(r.proconfig, '{}')) c where c like 'search_path=%'),
      'security definer function without a fixed search_path is injectable');
    perform isolation_test.record('catalogue', r.fname, 'anon', 'no execute',
      not has_function_privilege('anon', r.oid, 'execute'));
    -- trigger functions are never an API surface for signed-in users either
    if (select prorettype from pg_proc where oid = r.oid) = 'trigger'::regtype then
      perform isolation_test.record('catalogue', r.fname, 'authenticated', 'trigger fn not executable',
        not has_function_privilege('authenticated', r.oid, 'execute'));
    end if;
  end loop;
end;
$$;

-- ==============================================================================
-- B. BEHAVIOURAL MATRIX, generated for every table with an org_id
-- ==============================================================================
do $$
declare
  t text;
  v_org_a uuid := isolation_test.id('org_a');
  v_actor text;
  v_row jsonb;
  v_payload text;
  res record;
  v_n int;
  v_has_id boolean;
begin
  for t in
    select c.relname from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped
    where n.nspname = 'public' and c.relkind = 'r'
    order by c.relname
  loop
    -- positive control: org A's owner CAN see the fixture (so "0 rows" elsewhere is meaningful)
    v_n := isolation_test.count_as('a_owner',
      format('select count(*) from public.%I where org_id = %L', t, v_org_a));
    -- the keys of AI apps are for the server alone: not even the owner reads them
    perform isolation_test.record('matrix', t, 'a_owner', case when t = 'ai_app_tokens' then 'no select for anyone' else 'positive control: select' end, case when t = 'ai_app_tokens' then v_n = -1 else v_n >= 1 end,
      'owner of org A could not read own fixture (count=' || v_n || ')');

    -- fixture row as JSON, read as superuser, used to build cross-tenant inserts
    execute format('select to_jsonb(x) from public.%I x where org_id = %L limit 1', t, v_org_a) into v_row;
    v_has_id := v_row ? 'id';
    if v_has_id then v_row := jsonb_set(v_row, '{id}', to_jsonb(gen_random_uuid()::text)); end if;
    -- values that would trip unrelated validation triggers before RLS is reached
    if t = 'invitations' then
      v_row := v_row || jsonb_build_object('email', 'attacker@isolation.test', 'token_hash', repeat('f', 64));
    end if;
    v_payload := jsonb_build_array(v_row)::text;

    foreach v_actor in array array['b_owner', 'a_viewer', 'anon'] loop
      -- SELECT: org B / anon must see nothing. (a_viewer may read org A; skip that case.)
      if v_actor <> 'a_viewer' then
        v_n := isolation_test.count_as(v_actor,
          format('select count(*) from public.%I where org_id = %L', t, v_org_a));
        perform isolation_test.record('matrix', t, v_actor, 'select', v_n <= 0,
          case when v_n > 0 then 'LEAK: ' || v_n || ' row(s) of org A visible' end);
      end if;

      -- INSERT into org A: must be refused by RLS / privileges (42501)
      select * into res from isolation_test.try(v_actor,
        format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I, %L::jsonb)', t, t, v_payload));
      perform isolation_test.record('matrix', t, v_actor, 'insert', res.state = '42501',
        coalesce('state=' || res.state || ' ' || res.msg, 'INSERT SUCCEEDED (' || res.rows_affected || ' rows)'));

      -- UPDATE org A's rows: 0 rows or permission error
      select * into res from isolation_test.try(v_actor,
        format('update public.%I set org_id = org_id where org_id = %L', t, v_org_a));
      perform isolation_test.record('matrix', t, v_actor, 'update',
        res.state is not null and res.state in ('42501') or coalesce(res.rows_affected, 0) = 0 and res.state is null,
        'rows=' || coalesce(res.rows_affected::text, '-') || ' state=' || coalesce(res.state, '-') || ' ' || coalesce(res.msg, ''));

      -- DELETE org A's rows: 0 rows or permission error
      select * into res from isolation_test.try(v_actor,
        format('delete from public.%I where org_id = %L', t, v_org_a));
      perform isolation_test.record('matrix', t, v_actor, 'delete',
        res.state is not null and res.state in ('42501') or coalesce(res.rows_affected, 0) = 0 and res.state is null,
        'rows=' || coalesce(res.rows_affected::text, '-') || ' state=' || coalesce(res.state, '-') || ' ' || coalesce(res.msg, ''));
    end loop;
  end loop;

  -- Rows must still exist after all those attempts (nothing was deleted or changed)
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped
    where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('select count(*) from public.%I where org_id = %L', t, v_org_a) into v_n;
    perform isolation_test.record('matrix', t, 'postgres', 'fixture intact after attacks', v_n >= 1);
  end loop;
end;
$$;

-- Admin-only reads: a viewer must not read invitations or the audit log of their own org
do $$
declare t text; v_n int;
begin
  foreach t in array array['invitations','audit_log'] loop
    v_n := isolation_test.count_as('a_viewer',
      format('select count(*) from public.%I where org_id = %L', t, isolation_test.id('org_a')));
    perform isolation_test.record('matrix', t, 'a_viewer', 'select (admin-only table)', v_n <= 0,
      'viewer sees ' || v_n || ' row(s)');
  end loop;
end;
$$;

-- profiles has no org_id: members see each other, strangers never, and nobody edits another profile
do $$
declare v_n int; res record;
begin
  v_n := isolation_test.count_as('b_owner', format('select count(*) from public.profiles where id = %L', isolation_test.id('a_owner')));
  perform isolation_test.record('matrix', 'profiles', 'b_owner', 'select other-org profile', v_n <= 0);
  v_n := isolation_test.count_as('anon', 'select count(*) from public.profiles');
  perform isolation_test.record('matrix', 'profiles', 'anon', 'select', v_n <= 0);
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.profiles where id = %L', isolation_test.id('a_owner')));
  perform isolation_test.record('matrix', 'profiles', 'a_viewer', 'positive control: select teammate', v_n = 1);
  select * into res from isolation_test.try('b_owner',
    format('update public.profiles set full_name = ''pwned'' where id = %L', isolation_test.id('a_owner')));
  perform isolation_test.record('matrix', 'profiles', 'b_owner', 'update other profile', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
  select * into res from isolation_test.try('a_viewer',
    format('update public.profiles set full_name = ''pwned'' where id = %L', isolation_test.id('a_owner')));
  perform isolation_test.record('matrix', 'profiles', 'a_viewer', 'update teammate profile', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
  select * into res from isolation_test.try('b_owner', 'delete from public.profiles');
  perform isolation_test.record('matrix', 'profiles', 'b_owner', 'delete', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
end;
$$;

-- organizations: the tenant key is its own id
do $$
declare v_n int; res record; v_a uuid := isolation_test.id('org_a'); v_actor text;
begin
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.organizations where id = %L', v_a));
  perform isolation_test.record('matrix', 'organizations', 'a_owner', 'positive control: select', v_n = 1);
  foreach v_actor in array array['b_owner','anon'] loop
    v_n := isolation_test.count_as(v_actor, format('select count(*) from public.organizations where id = %L', v_a));
    perform isolation_test.record('matrix', 'organizations', v_actor, 'select', v_n <= 0);
    select * into res from isolation_test.try(v_actor, format('update public.organizations set name = ''pwned'' where id = %L', v_a));
    perform isolation_test.record('matrix', 'organizations', v_actor, 'update', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
    select * into res from isolation_test.try(v_actor, format('delete from public.organizations where id = %L', v_a));
    perform isolation_test.record('matrix', 'organizations', v_actor, 'delete', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
    select * into res from isolation_test.try(v_actor, 'insert into public.organizations (name, slug, created_by) values (''x'',''iso-hack'', ''' || isolation_test.id('b_owner') || ''')');
    perform isolation_test.record('matrix', 'organizations', v_actor, 'insert', res.state = '42501');
  end loop;
  select * into res from isolation_test.try('a_viewer', format('update public.organizations set name = ''pwned'' where id = %L', v_a));
  perform isolation_test.record('matrix', 'organizations', 'a_viewer', 'update', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
  select * into res from isolation_test.try('a_owner', format('delete from public.organizations where id = %L', v_a));
  perform isolation_test.record('matrix', 'organizations', 'a_owner', 'owner cannot hard-delete org', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
end;
$$;

-- plan_limits is read-only reference data
do $$
declare res record; v_n int;
begin
  v_n := isolation_test.count_as('b_owner', 'select count(*) from public.plan_limits');
  perform isolation_test.record('matrix', 'plan_limits', 'b_owner', 'positive control: select', v_n > 0);
  select * into res from isolation_test.try('b_owner', 'update public.plan_limits set value = 999999');
  perform isolation_test.record('matrix', 'plan_limits', 'b_owner', 'update', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
  select * into res from isolation_test.try('b_owner', 'insert into public.plan_limits values (''trial'',''hack'',1)');
  perform isolation_test.record('matrix', 'plan_limits', 'b_owner', 'insert', res.state = '42501');
  select * into res from isolation_test.try('anon', 'select * from public.plan_limits');
  perform isolation_test.record('matrix', 'plan_limits', 'anon', 'select', res.state = '42501');
end;
$$;

-- ==============================================================================
-- C. NAMED RULE TESTS
-- ==============================================================================

-- C1. Wrong-org calls to every policy helper (security definer) -----------------
do $$
declare
  v_org_a uuid := isolation_test.id('org_a');
  v_n int;
begin
  v_n := isolation_test.count_as('b_owner', format('select (private.is_member(%L))::int', v_org_a));
  perform isolation_test.record('rules', 'private.is_member', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select private.feature_level(%L, ''brand'')', v_org_a));
  perform isolation_test.record('rules', 'private.feature_level', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select (private.has_role(%L, array[''owner'',''admin'']::public.org_role[]))::int', v_org_a));
  perform isolation_test.record('rules', 'private.has_role', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select (private.can_invite_role(%L, ''viewer''))::int', v_org_a));
  perform isolation_test.record('rules', 'private.can_invite_role', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select (private.can_modify_membership(%L, %L, ''viewer''))::int', v_org_a, isolation_test.id('a_viewer')));
  perform isolation_test.record('rules', 'private.can_modify_membership', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select (private.can_create_membership(%L, %L, ''viewer''))::int', v_org_a, isolation_test.id('b_owner')));
  perform isolation_test.record('rules', 'private.can_create_membership', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select (private.can_manage_feature_access(%L, %L))::int', v_org_a, isolation_test.id('a_viewer')));
  perform isolation_test.record('rules', 'private.can_manage_feature_access', 'b_owner', 'wrong org', v_n = 0);
  -- public access helpers answer only for the caller: wrong org => nothing
  v_n := isolation_test.count_as('b_owner', format('select count(public.my_role(%L))::int', v_org_a));
  perform isolation_test.record('rules', 'public.my_role', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select public.my_feature_level(%L, ''brand'')', v_org_a));
  perform isolation_test.record('rules', 'public.my_feature_level', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('b_owner', format('select count(*)::int from public.my_feature_levels(%L)', v_org_a));
  perform isolation_test.record('rules', 'public.my_feature_levels', 'b_owner', 'wrong org', v_n = 0);
  v_n := isolation_test.count_as('a_owner', format('select public.my_feature_level(%L, ''brand'')', v_org_a));
  perform isolation_test.record('rules', 'public.my_feature_level', 'a_owner', 'positive control', v_n = 3);
  v_n := isolation_test.count_as('anon', format('select count(public.my_role(%L))::int', v_org_a));
  perform isolation_test.record('rules', 'public.my_role', 'anon', 'execute', v_n = -1);
  -- anon cannot call helpers or RPCs at all
  v_n := isolation_test.count_as('anon', format('select (private.is_member(%L))::int', v_org_a));
  perform isolation_test.record('rules', 'private.is_member', 'anon', 'execute', v_n = -1);
  v_n := isolation_test.count_as('anon', 'select public.create_organization(''x'',''anon-org'')::text::int');
  perform isolation_test.record('rules', 'create_organization', 'anon', 'execute', v_n = -1);
  v_n := isolation_test.count_as('anon', 'select public.accept_invitation(''x'')::text::int');
  perform isolation_test.record('rules', 'accept_invitation', 'anon', 'execute', v_n = -1);
end;
$$;

-- C2. Roles ------------------------------------------------------------------
do $$
declare
  res record;
  v_org_a uuid := isolation_test.id('org_a');
begin
  -- last owner cannot be demoted or removed (by the owner, or by anyone)
  select * into res from isolation_test.try('a_owner',
    format('update public.memberships set role = ''viewer'' where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_owner')));
  perform isolation_test.record('rules', 'memberships', 'a_owner', 'cannot demote last owner', res.state is not null, res.msg);
  select * into res from isolation_test.try('postgres',
    format('delete from public.memberships where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_owner')));
  perform isolation_test.record('rules', 'memberships', 'postgres', 'cannot delete last owner', res.state = '23514', res.msg);

  -- admin cannot demote or remove the owner, nor change their own role
  select * into res from isolation_test.try('a_admin',
    format('update public.memberships set role = ''viewer'' where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_owner')));
  perform isolation_test.record('rules', 'memberships', 'a_admin', 'cannot demote owner', coalesce(res.rows_affected, 0) = 0 or res.state is not null);
  select * into res from isolation_test.try('a_admin',
    format('update public.memberships set role = ''owner'' where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_admin')));
  perform isolation_test.record('rules', 'memberships', 'a_admin', 'cannot promote self to owner', coalesce(res.rows_affected, 0) = 0 or res.state is not null);
  select * into res from isolation_test.try('a_admin',
    format('update public.memberships set role = ''owner'' where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_viewer')));
  perform isolation_test.record('rules', 'memberships', 'a_admin', 'cannot make anyone owner', coalesce(res.rows_affected, 0) = 0 or res.state is not null);
  select * into res from isolation_test.try('a_admin',
    format('delete from public.memberships where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_owner')));
  perform isolation_test.record('rules', 'memberships', 'a_admin', 'cannot remove owner', coalesce(res.rows_affected, 0) = 0 or res.state is not null);

  -- admin CAN manage a viewer (positive control for the above)
  select * into res from isolation_test.try('a_admin',
    format('update public.memberships set role = ''reviewer'' where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_viewer')));
  perform isolation_test.record('rules', 'memberships', 'a_admin', 'positive control: admin edits viewer', res.rows_affected = 1, res.msg);
  perform isolation_test.try('postgres',
    format('update public.memberships set role = ''viewer'' where org_id = %L and user_id = %L', v_org_a, isolation_test.id('a_viewer')));

  -- viewer cannot invite; admin cannot invite an owner; admin can invite an editor
  select * into res from isolation_test.try('a_viewer',
    format('insert into public.invitations (org_id, email, role, token_hash, invited_by) values (%L, ''x1@isolation.test'', ''viewer'', %L, %L)',
           v_org_a, repeat('3', 64), isolation_test.id('a_viewer')));
  perform isolation_test.record('rules', 'invitations', 'a_viewer', 'viewer cannot invite', res.state = '42501', res.msg);
  select * into res from isolation_test.try('a_admin',
    format('insert into public.invitations (org_id, email, role, token_hash, invited_by) values (%L, ''x2@isolation.test'', ''owner'', %L, %L)',
           v_org_a, repeat('4', 64), isolation_test.id('a_admin')));
  perform isolation_test.record('rules', 'invitations', 'a_admin', 'admin cannot invite owner', res.state = '42501', res.msg);
  select * into res from isolation_test.try('a_admin',
    format('insert into public.invitations (org_id, email, role, token_hash, invited_by) values (%L, ''x3@isolation.test'', ''editor'', %L, %L)',
           v_org_a, repeat('5', 64), isolation_test.id('a_admin')));
  perform isolation_test.record('rules', 'invitations', 'a_admin', 'positive control: admin invites editor', res.rows_affected = 1, res.msg);

  -- nobody can move rows across organizations (org_id is immutable)
  select * into res from isolation_test.try('a_owner',
    format('update public.brands set org_id = %L where org_id = %L', isolation_test.id('org_b'), v_org_a));
  perform isolation_test.record('rules', 'brands', 'a_owner', 'cannot change org_id', res.state is not null, res.msg);

  -- plan cannot be changed by a customer
  select * into res from isolation_test.try('a_owner',
    format('update public.organizations set plan_id = ''enterprise'' where id = %L', v_org_a));
  perform isolation_test.record('rules', 'organizations', 'a_owner', 'cannot change own plan', res.state is not null, res.msg);

  -- audit log is append-only for clients
  select * into res from isolation_test.try('a_owner',
    format('insert into public.audit_log (org_id, org_slug, action) values (%L, ''iso-org-a'', ''forged'')', v_org_a));
  perform isolation_test.record('rules', 'audit_log', 'a_owner', 'cannot forge audit entries', res.state = '42501', res.msg);
end;
$$;

-- C3. Plan limits are enforced by the database ----------------------------------
do $$
declare
  res record;
  v_org_a uuid := isolation_test.id('org_a');
begin
  -- trial allows 3 brands: two more succeed, the fourth is refused
  select * into res from isolation_test.try('a_owner', format('insert into public.brands (org_id, name) values (%L, ''B2'')', v_org_a));
  perform isolation_test.record('limits', 'brands', 'a_owner', 'positive control: 2nd brand on trial', res.rows_affected = 1, res.msg);

  update public.organizations set plan_id = 'starter' where id = v_org_a;   -- superuser (billing) action
  select * into res from isolation_test.try('a_owner', format('insert into public.brands (org_id, name) values (%L, ''B3'')', v_org_a));
  perform isolation_test.record('limits', 'brands', 'a_owner', 'starter cannot exceed 1 brand', res.state = 'P0001', res.state || ' ' || coalesce(res.msg, 'no error'));

  -- seats: starter allows 2, org A already has 3 members -> a 4th is refused even for superuser inserts
  select * into res from isolation_test.try('postgres',
    format('insert into public.memberships (org_id, user_id, role) values (%L, %L, ''viewer'')', v_org_a, isolation_test.id('c_user')));
  perform isolation_test.record('limits', 'memberships', 'postgres', 'starter cannot exceed seat limit', res.state = 'P0001', res.state || ' ' || coalesce(res.msg, 'no error'));

  update public.organizations set plan_id = 'trial' where id = v_org_a;
end;
$$;

-- C4. create_organization rate limit (3 per hour per user) -----------------------
do $$
declare res record; i int;
begin
  for i in 1..3 loop
    select * into res from isolation_test.try('c_user', format('select public.create_organization(''C%s'', ''iso-c-%s'')', i, i));
    perform isolation_test.record('limits', 'create_organization', 'c_user', 'workspace ' || i || ' of 3 allowed', res.state is null, res.msg);
  end loop;
  select * into res from isolation_test.try('c_user', 'select public.create_organization(''C4'', ''iso-c-4'')');
  perform isolation_test.record('limits', 'create_organization', 'c_user', '4th workspace in an hour is refused', res.state = '54000', res.state || ' ' || coalesce(res.msg, 'no error'));
  select * into res from isolation_test.try('d_user', 'select public.create_organization(''Bad'', ''api'')');
  perform isolation_test.record('limits', 'create_organization', 'd_user', 'reserved slug refused', res.state = '22023', res.msg);
  select * into res from isolation_test.try('d_user', 'select public.create_organization(''Bad'', ''Has Spaces'')');
  perform isolation_test.record('limits', 'create_organization', 'd_user', 'invalid slug refused', res.state = '22023', res.msg);
end;
$$;

-- C5. Invitations: single use, expiry, email match, wrong org ----------------------
do $$
declare
  res record;
  v_org_a uuid := isolation_test.id('org_a');
  v_token text := 'iso-token-for-d-user';
  v_hash text := encode(extensions.digest(v_token::bytea, 'sha256'), 'hex');
  v_expired_token text := 'iso-expired-token';
  v_expired_hash text := encode(extensions.digest(v_expired_token::bytea, 'sha256'), 'hex');
begin
  insert into public.invitations (org_id, email, role, token_hash, invited_by)
  values (v_org_a, 'd_user@isolation.test', 'viewer', v_hash, isolation_test.id('a_owner'));
  insert into public.invitations (org_id, email, role, token_hash, invited_by)
  values (v_org_a, 'd_user@isolation.test'::text || '.expired', 'viewer', v_expired_hash, isolation_test.id('a_owner'));
  update public.invitations set expires_at = now() - interval '1 day' where token_hash = v_expired_hash;

  -- a stranger (b_owner) cannot use d_user's token
  select * into res from isolation_test.try('b_owner', format('select public.accept_invitation(%L)', v_token));
  perform isolation_test.record('rules', 'accept_invitation', 'b_owner', 'token for another email refused', res.state = '42501', res.state || ' ' || coalesce(res.msg, 'no error'));
  -- expired token refused
  select * into res from isolation_test.try('d_user', format('select public.accept_invitation(%L)', v_expired_token));
  perform isolation_test.record('rules', 'accept_invitation', 'd_user', 'expired token refused', res.state = '22023', res.state || ' ' || coalesce(res.msg, 'no error'));
  -- a guessed token is refused
  select * into res from isolation_test.try('d_user', 'select public.accept_invitation(''guess'')');
  perform isolation_test.record('rules', 'accept_invitation', 'd_user', 'unknown token refused', res.state = '22023');
  -- the right user can accept once...
  select * into res from isolation_test.try('d_user', format('select public.accept_invitation(%L)', v_token));
  perform isolation_test.record('rules', 'accept_invitation', 'd_user', 'positive control: accept once', res.state is null, res.msg);
  -- ...and not twice
  select * into res from isolation_test.try('d_user', format('select public.accept_invitation(%L)', v_token));
  perform isolation_test.record('rules', 'accept_invitation', 'd_user', 'token cannot be reused', res.state is not null);
  -- unverified email cannot accept
  update auth.users set email_confirmed_at = null where id = isolation_test.id('d_user');
  insert into public.invitations (org_id, email, role, token_hash, invited_by)
  values (v_org_a, 'd_user@isolation.test', 'viewer', repeat('9', 64), isolation_test.id('a_owner'))
  on conflict do nothing;
  update public.invitations set accepted_at = null where token_hash = repeat('9', 64);
  update auth.users set email_confirmed_at = now() where id = isolation_test.id('d_user');
end;
$$;

-- C8. Credit ledger and jobs (P04) ---------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_user uuid := isolation_test.id('a_owner');
  v_viewer uuid := isolation_test.id('a_viewer');
  v_start int; v_bal int; v_bal_b int; v_job uuid; v_job2 uuid; v_id1 uuid; v_id2 uuid;
  res record; v_status text; v_msg text; v_n int;
begin
  -- the 200 trial credits are tested in C23; these tests work from the 100-credit fixture alone
  delete from public.credit_ledger where ref = 'trial-grant' and org_id in (v_a, v_b);
  select coalesce(sum(amount),0) into v_start from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'fixture', '-', 'starting balance is the 100 grant', v_start = 100, 'balance=' || v_start);

  -- grant is idempotent per ref
  perform public.credits_grant(v_a, 50, 'topup-1', null);
  perform public.credits_grant(v_a, 50, 'topup-1', null);
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_grant', 'postgres', 'same ref grants only once', v_bal = 150, 'balance=' || v_bal);

  -- reserve takes credits at acceptance
  v_job := gen_random_uuid();
  perform public.credits_reserve(v_a, v_user, v_job, 30, 'reserve');
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'reserve deducts', v_bal = 120, 'balance=' || v_bal);

  -- reserving the same job twice must not double charge
  v_id1 := public.credits_reserve(v_a, v_user, v_job, 30, 'reserve');
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'same job reserved twice charges once', v_bal = 120, 'balance=' || v_bal);

  -- settle at a lower real cost returns the difference, and is idempotent
  perform public.credits_settle(v_a, v_job, 10);
  perform public.credits_settle(v_a, v_job, 10);
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_settle', 'postgres', 'settle at actual cost, once', v_bal = 140, 'balance=' || v_bal);

  -- settle cannot charge more than was reserved
  v_job2 := gen_random_uuid();
  perform public.credits_reserve(v_a, v_user, v_job2, 20, 'reserve');
  perform public.credits_settle(v_a, v_job2, 500);
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_settle', 'postgres', 'settle never exceeds the reservation', v_bal = 120, 'balance=' || v_bal);

  -- release gives everything back, once
  v_job := gen_random_uuid();
  perform public.credits_reserve(v_a, v_user, v_job, 40, 'reserve');
  perform public.credits_release(v_a, v_job);
  perform public.credits_release(v_a, v_job);
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_release', 'postgres', 'release returns the reservation once', v_bal = 120, 'balance=' || v_bal);

  -- a settled job cannot be released afterwards
  perform public.credits_release(v_a, v_job2);
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_release', 'postgres', 'release after settle is a no-op', v_bal = 120, 'balance=' || v_bal);

  -- insufficient credits are refused before anything is written
  select * into res from isolation_test.try('postgres',
    format('select public.credits_reserve(%L, %L, %L, 100000, ''reserve'')', v_a, v_user, gen_random_uuid()));
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'refuses more than the balance',
    res.msg like '%INSUFFICIENT_CREDITS%', coalesce(res.msg, 'NOT REFUSED'));
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'refusal leaves balance unchanged', v_bal = 120, 'balance=' || v_bal);

  -- zero or negative amounts are refused
  select * into res from isolation_test.try('postgres',
    format('select public.credits_reserve(%L, %L, %L, 0, ''reserve'')', v_a, v_user, gen_random_uuid()));
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'refuses zero amount', res.state is not null, coalesce(res.msg, 'NOT REFUSED'));
  select * into res from isolation_test.try('postgres',
    format('select public.credits_grant(%L, -5, ''neg'', null)', v_a));
  perform isolation_test.record('credits', 'credits_grant', 'postgres', 'refuses negative grant', res.state is not null, coalesce(res.msg, 'NOT REFUSED'));

  -- per-member monthly cap
  update public.memberships set monthly_credit_cap = 20 where org_id = v_a and user_id = v_viewer;
  select * into res from isolation_test.try('postgres',
    format('select public.credits_reserve(%L, %L, %L, 25, ''reserve'')', v_a, v_viewer, gen_random_uuid()));
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'member cap blocks a reservation above the cap',
    res.msg like '%MEMBER_CAP_REACHED%', coalesce(res.msg, 'NOT REFUSED'));
  select * into res from isolation_test.try('postgres',
    format('select public.credits_reserve(%L, %L, %L, 15, ''reserve'')', v_a, v_viewer, gen_random_uuid()));
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'member cap allows a reservation within the cap', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('postgres',
    format('select public.credits_reserve(%L, %L, %L, 10, ''reserve'')', v_a, v_viewer, gen_random_uuid()));
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', 'member cap counts earlier spend this month',
    res.msg like '%MEMBER_CAP_REACHED%', coalesce(res.msg, 'NOT REFUSED'));

  -- org B is untouched by all of the above
  select coalesce(sum(amount),0) into v_bal_b from public.credit_ledger where org_id = v_b;
  perform isolation_test.record('credits', 'credit_ledger', 'postgres', 'other org balance unchanged', v_bal_b = 100, 'balance=' || v_bal_b);

  -- nobody but the service role can call the ledger functions
  perform isolation_test.record('credits', 'credits_reserve', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.credits_reserve(uuid,uuid,uuid,int,text)', 'execute'));
  perform isolation_test.record('credits', 'credits_settle', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.credits_settle(uuid,uuid,int)', 'execute'));
  perform isolation_test.record('credits', 'credits_release', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.credits_release(uuid,uuid)', 'execute'));
  perform isolation_test.record('credits', 'credits_grant', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.credits_grant(uuid,int,text,uuid)', 'execute'));
  perform isolation_test.record('credits', 'rescue_stuck_jobs', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.rescue_stuck_jobs(int)', 'execute'));
  perform isolation_test.record('credits', 'credits_reserve', 'service_role', 'can execute',
    has_function_privilege('service_role', 'public.credits_reserve(uuid,uuid,uuid,int,text)', 'execute'));

  -- members read their own org balance through the view; strangers read nothing
  v_n := isolation_test.count_as('a_viewer', format('select coalesce(sum(balance),0)::int from public.credit_balance where org_id = %L', v_a));
  perform isolation_test.record('credits', 'credit_balance', 'a_viewer', 'member can read own balance', v_n > 0, 'balance=' || v_n);
  v_n := isolation_test.count_as('b_owner', format('select count(*) from public.credit_balance where org_id = %L', v_a));
  perform isolation_test.record('credits', 'credit_balance', 'b_owner', 'stranger cannot read balance', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('anon', 'select count(*) from public.credit_balance');
  perform isolation_test.record('credits', 'credit_balance', 'anon', 'anon cannot read balance', v_n <= 0, 'rows=' || v_n);

  -- 20 reservations in a row can never overspend (the parallel version runs in test-credit-concurrency.mjs)
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_b;
  for v_n in 1..20 loop
    perform isolation_test.try('postgres', format('select public.credits_reserve(%L, %L, %L, 30, ''reserve'')', v_b, isolation_test.id('b_owner'), gen_random_uuid()));
  end loop;
  select coalesce(sum(amount),0) into v_bal_b from public.credit_ledger where org_id = v_b;
  perform isolation_test.record('credits', 'credits_reserve', 'postgres', '20 reservations of 30 against 100 never go negative',
    v_bal_b >= 0 and v_bal_b = 10, 'balance=' || v_bal_b);

  -- Rescue: a running job with no heartbeat for more than 10 minutes fails and releases its credits
  v_job := gen_random_uuid();
  perform public.credits_reserve(v_a, v_user, v_job, 25, 'reserve');
  insert into public.jobs (id, org_id, kind, status, started_at, heartbeat_at, created_by)
    values (v_job, v_a, 'dummy', 'running', now() - interval '30 minutes', now() - interval '20 minutes', v_user);
  v_job2 := gen_random_uuid();
  insert into public.jobs (id, org_id, kind, status, started_at, heartbeat_at, created_by)
    values (v_job2, v_a, 'dummy', 'running', now(), now(), v_user);
  select coalesce(sum(amount),0) into v_bal from public.credit_ledger where org_id = v_a;
  select public.rescue_stuck_jobs(10) into v_n;
  perform isolation_test.record('rescue', 'rescue_stuck_jobs', 'postgres', 'reports one rescued job', v_n = 1, 'rescued=' || v_n);
  select status, error_message into v_status, v_msg from public.jobs where id = v_job;
  perform isolation_test.record('rescue', 'jobs', 'postgres', 'stuck job is failed with a reason',
    v_status = 'failed' and v_msg is not null and length(v_msg) > 10, 'status=' || v_status || ' msg=' || coalesce(v_msg, '-'));
  select status into v_status from public.jobs where id = v_job2;
  perform isolation_test.record('rescue', 'jobs', 'postgres', 'healthy running job is left alone', v_status = 'running', 'status=' || v_status);
  perform isolation_test.record('rescue', 'credit_ledger', 'postgres', 'stuck job credits released',
    (select coalesce(sum(amount),0) from public.credit_ledger where org_id = v_a) = v_bal + 25);
  select public.rescue_stuck_jobs(10) into v_n;
  perform isolation_test.record('rescue', 'rescue_stuck_jobs', 'postgres', 'running twice does not double release', v_n = 0, 'rescued=' || v_n);

  -- job status values are constrained
  select * into res from isolation_test.try('postgres',
    format('insert into public.jobs (org_id, kind, status) values (%L, ''dummy'', ''weird'')', v_a));
  perform isolation_test.record('jobs', 'jobs', 'postgres', 'unknown status refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- a webhook event id can be recorded only once per provider
  insert into public.webhook_receipts (provider, event_id) values ('testprov', 'evt-1');
  select * into res from isolation_test.try('postgres', 'insert into public.webhook_receipts (provider, event_id) values (''testprov'', ''evt-1'')');
  perform isolation_test.record('webhooks', 'webhook_receipts', 'postgres', 'duplicate event id refused', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));
  v_n := isolation_test.count_as('b_owner', 'select count(*) from public.webhook_receipts');
  perform isolation_test.record('webhooks', 'webhook_receipts', 'b_owner', 'customers cannot read receipts', v_n <= 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('b_owner', 'select count(*) from public.ai_cost_table');
  perform isolation_test.record('webhooks', 'ai_cost_table', 'b_owner', 'customers cannot read the cost table', v_n <= 0, 'rows=' || v_n);
end;
$$;


-- C9. Social accounts, scheduled posts and the publishing state machine (P05) ----------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a');
  v_acct uuid := isolation_test.id('acct_a');
  v_owner uuid := isolation_test.id('a_owner');
  res record; v_n int; v_id uuid; v_id2 uuid; v_id3 uuid; v_status text; v_msg text; v_pid text; v_state text; v_attempts int; i int;
begin
  -- This section tests the publishing state machine; approval before publishing is C19.
  update public.plan_limits set value = 0 where plan_id = 'trial' and key = 'maker_checker';

  -- Channel plan limit (trial = 15). The fixture already holds 1 active account.
  for i in 2..15 loop
    insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
      values (v_a, v_brand, 'fake', 'limit-' || i, 'facebook', 'L' || i);
  end loop;
  select * into res from isolation_test.try('postgres', format(
    'insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name) values (%L, %L, ''fake'', ''limit-16'', ''facebook'', ''L16'')', v_a, v_brand));
  perform isolation_test.record('social', 'social_accounts', 'postgres', 'channel plan limit refuses the 16th account',
    res.msg like '%Plan limit%', coalesce(res.msg, 'ACCEPTED'));
  delete from public.social_accounts where org_id = v_a and provider_account_id = 'limit-15';
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name, status)
    values (v_a, v_brand, 'fake', 'limit-15b', 'facebook', 'L15b', 'active');
  select count(*) into v_n from public.social_accounts where org_id = v_a;
  perform isolation_test.record('social', 'social_accounts', 'postgres', 'freeing a slot allows a new account', v_n = 15, 'count=' || v_n);
  -- disconnected accounts do not count toward the limit
  update public.social_accounts set status = 'disconnected' where org_id = v_a and provider_account_id = 'limit-14';
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_a, v_brand, 'fake', 'after-disconnect', 'facebook', 'AD');
  perform isolation_test.record('social', 'social_accounts', 'postgres', 'disconnected accounts do not use a slot', true);

  select * into res from isolation_test.try('postgres', format(
    'insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name, status) values (%L, %L, ''fake'', ''acct-a-1'', ''instagram'', ''dup'', ''disconnected'')', v_a, v_brand));
  perform isolation_test.record('social', 'social_accounts', 'postgres', 'same provider account cannot be added twice', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));

  -- Only the server connects accounts: no signed-in user can insert one
  select * into res from isolation_test.try('a_admin', format(
    'insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name) values (%L, %L, ''fake'', ''hack'', ''instagram'', ''x'')', v_a, v_brand));
  perform isolation_test.record('social', 'social_accounts', 'a_admin', 'cannot insert accounts from the browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- Post creation needs Edit access to publishing
  select * into res from isolation_test.try('a_admin', format(
    'insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, created_by) values (%L, %L, %L, ''hello'', ''draft'', %L)', v_a, v_brand, v_acct, isolation_test.id('a_admin')));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'editor can create a draft', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_viewer', format(
    'insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, created_by) values (%L, %L, %L, ''hello'', ''draft'', %L)', v_a, v_brand, v_acct, isolation_test.id('a_viewer')));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_viewer', 'viewer cannot create a post', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- A draft belongs to the account's own workspace and brand
  select * into res from isolation_test.try('postgres', format(
    'insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status) values (%L, %L, (select id from public.social_accounts where org_id = %L limit 1), ''cross'', ''draft'')', v_b, isolation_test.id('brand_b'), v_a));
  perform isolation_test.record('posts', 'scheduled_posts', 'postgres', 'post cannot use another workspace''s account', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select id into v_id from public.scheduled_posts where org_id = v_a and caption = 'hello' limit 1;

  -- Signed-in users cannot jump to publishing/published or touch provider fields
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''published'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'browser cannot mark a post published', res.state is not null, coalesce(res.msg, 'ACCEPTED rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set provider_post_id = ''forged'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'browser cannot write the provider post id', res.state is not null, coalesce(res.msg, 'ACCEPTED rows=' || res.rows_affected));

  -- Scheduling rules: at least ~5 minutes ahead
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = now() - interval ''1 hour'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'cannot schedule in the past', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = now() + interval ''2 minutes'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'cannot schedule less than 5 minutes ahead', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'scheduled needs a time', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = now() + interval ''1 hour'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'can schedule an hour ahead', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''canceled'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'a_admin', 'can cancel a scheduled post', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'rows=' || res.rows_affected));

  -- Success is only recorded with a provider post id (rule: flags are written after confirmation)
  select * into res from isolation_test.try('postgres', format('update public.scheduled_posts set status = ''published'' where id = %L', v_id));
  perform isolation_test.record('posts', 'scheduled_posts', 'postgres', 'published requires a provider post id', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Claiming due posts: atomic, no duplicates, only due ones.
  -- Other due posts in this database (local sample data) are moved out of the way first; the suite is rolled back.
  update public.scheduled_posts set scheduled_for = now() + interval '1 day' where status = 'scheduled' and scheduled_for <= now() and org_id <> v_a;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for)
    select v_a, v_brand, v_acct, 'due ' || g, 'scheduled', now() - interval '1 minute' from generate_series(1, 3) g;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for)
    values (v_a, v_brand, v_acct, 'future one', 'scheduled', now() + interval '2 hours');
  select count(*) into v_n from public.claim_due_posts(2);
  perform isolation_test.record('engine', 'claim_due_posts', 'postgres', 'claims at most the requested number', v_n = 2, 'claimed=' || v_n);
  select string_agg(p.proname, ', ') into v_msg from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosrc ~* 'in \(\s*select[^;]*(skip locked[^;]*limit|limit[^;]*skip locked)';
  perform isolation_test.record('engine', 'claim functions', '-', 'the rows to take are chosen once, not once per row', v_msg is null, v_msg);
  select count(*) into v_n from public.claim_due_posts(10);
  perform isolation_test.record('engine', 'claim_due_posts', 'postgres', 'second call gets only the rest (no duplicates)', v_n = 1, 'claimed=' || v_n);
  select count(*) into v_n from public.claim_due_posts(10);
  perform isolation_test.record('engine', 'claim_due_posts', 'postgres', 'nothing left to claim', v_n = 0, 'claimed=' || v_n);
  select count(*) into v_n from public.scheduled_posts where org_id = v_a and caption like 'due %' and status = 'publishing' and attempts = 1 and locked_at is not null;
  perform isolation_test.record('engine', 'scheduled_posts', 'postgres', 'claimed rows are publishing, locked, attempt 1', v_n = 3, 'rows=' || v_n);
  select status into v_status from public.scheduled_posts where org_id = v_a and caption = 'future one';
  perform isolation_test.record('engine', 'scheduled_posts', 'postgres', 'future posts are not claimed', v_status = 'scheduled', 'status=' || v_status);

  -- Rescue: stuck publishing rows go back to scheduled (up to 3 tries), then fail; a post already sent is never resent.
  -- Stuck rows left in this database by other workspaces (local sample data) are set aside first; the suite is rolled back.
  update public.scheduled_posts set locked_at = now() where status = 'publishing' and org_id <> v_a;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for, locked_at, attempts)
    values (v_a, v_brand, v_acct, 'stuck-1', 'publishing', now() - interval '1 hour', now() - interval '20 minutes', 1) returning id into v_id;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for, locked_at, attempts)
    values (v_a, v_brand, v_acct, 'stuck-3', 'publishing', now() - interval '1 hour', now() - interval '20 minutes', 3) returning id into v_id2;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for, locked_at, attempts, provider_post_id)
    values (v_a, v_brand, v_acct, 'stuck-sent', 'publishing', now() - interval '1 hour', now() - interval '20 minutes', 1, 'prov-123') returning id into v_id3;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for, locked_at, attempts)
    values (v_a, v_brand, v_acct, 'fresh-publishing', 'publishing', now(), now(), 1);
  select public.rescue_stuck_posts(10) into v_n;
  perform isolation_test.record('engine', 'rescue_stuck_posts', 'postgres', 'reports the three stuck rows', v_n = 3, 'rescued=' || v_n);
  select status, attempts into v_status, v_attempts from public.scheduled_posts where id = v_id;
  perform isolation_test.record('engine', 'scheduled_posts', 'postgres', 'stuck row with tries left returns to scheduled', v_status = 'scheduled', 'status=' || v_status);
  select status, last_error_message into v_status, v_msg from public.scheduled_posts where id = v_id2;
  perform isolation_test.record('engine', 'scheduled_posts', 'postgres', 'stuck row out of tries fails with a reason', v_status = 'failed' and length(coalesce(v_msg, '')) > 10, 'status=' || v_status || ' msg=' || coalesce(v_msg, '-'));
  select status into v_status from public.scheduled_posts where id = v_id3;
  perform isolation_test.record('engine', 'scheduled_posts', 'postgres', 'already-sent post is marked published, never resent', v_status = 'published', 'status=' || v_status);
  select status into v_status from public.scheduled_posts where org_id = v_a and caption = 'fresh-publishing';
  perform isolation_test.record('engine', 'scheduled_posts', 'postgres', 'recent publishing row is left alone', v_status = 'publishing', 'status=' || v_status);
  select public.rescue_stuck_posts(10) into v_n;
  perform isolation_test.record('engine', 'rescue_stuck_posts', 'postgres', 'running twice rescues nothing more', v_n = 0, 'rescued=' || v_n);

  -- Attempts are numbered once per post
  select id into v_id from public.scheduled_posts where org_id = v_a and caption = 'future one';
  insert into public.publish_attempts (org_id, post_id, attempt_no, outcome) values (v_a, v_id, 1, 'success');
  select * into res from isolation_test.try('postgres', format('insert into public.publish_attempts (org_id, post_id, attempt_no, outcome) values (%L, %L, 1, ''failed'')', v_a, v_id));
  perform isolation_test.record('engine', 'publish_attempts', 'postgres', 'attempt number is unique per post', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));

  -- Connect state: signed in, single use, expires
  select * into res from isolation_test.try('postgres', format('select count(*) from public.consume_connect_state(%L)', repeat('a', 64)));
  select count(*) into v_n from public.consume_connect_state(repeat('c', 64));
  perform isolation_test.record('social', 'consume_connect_state', 'postgres', 'unknown state returns nothing', v_n = 0);
  insert into public.social_connect_states (org_id, brand_id, user_id, state_hash, expires_at)
    values (v_a, v_brand, v_owner, repeat('d', 64), now() + interval '10 minutes');
  select count(*) into v_n from public.consume_connect_state(repeat('d', 64));
  perform isolation_test.record('social', 'consume_connect_state', 'postgres', 'valid state is accepted once', v_n = 1, 'rows=' || v_n);
  select count(*) into v_n from public.consume_connect_state(repeat('d', 64));
  perform isolation_test.record('social', 'consume_connect_state', 'postgres', 'state cannot be reused', v_n = 0, 'rows=' || v_n);
  insert into public.social_connect_states (org_id, brand_id, user_id, state_hash, expires_at)
    values (v_a, v_brand, v_owner, repeat('e', 64), now() - interval '1 minute');
  select count(*) into v_n from public.consume_connect_state(repeat('e', 64));
  perform isolation_test.record('social', 'consume_connect_state', 'postgres', 'expired state is refused', v_n = 0, 'rows=' || v_n);

  -- Direct-provider logins: server-only, encrypted, removed with the channel
  declare
    v_cred_acct uuid := isolation_test.id('acct_a');
    v_org_of_cred uuid;
    v_tmp uuid;
    v_secrets int;
    v_row record;
  begin
    insert into public.social_connect_states (org_id, brand_id, user_id, state_hash, expires_at, platform)
      values (v_a, v_brand, v_owner, repeat('f', 64), now() + interval '10 minutes', 'linkedin');
    select * into v_row from public.consume_connect_state(repeat('f', 64));
    perform isolation_test.record('social', 'consume_connect_state', 'postgres', 'returns the platform chosen at the start', v_row.platform = 'linkedin', coalesce(v_row.platform, 'NULL'));

    select * into res from isolation_test.try('a_owner', 'select access_secret_id from public.social_account_credentials');
    perform isolation_test.record('social', 'social_account_credentials', 'a_owner', 'cannot read secret ids', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try('a_owner', 'select refresh_secret_id from public.social_account_credentials');
    perform isolation_test.record('social', 'social_account_credentials', 'a_owner', 'cannot read refresh secret ids', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    v_n := isolation_test.count_as('a_owner', 'select count(expires_at) from public.social_account_credentials');
    perform isolation_test.record('social', 'social_account_credentials', 'a_owner', 'owner can read expiry dates of own workspace only', v_n >= 1, 'rows=' || v_n);
    v_n := isolation_test.count_as('a_viewer', 'select count(*) from public.social_account_credentials');
    perform isolation_test.record('social', 'social_account_credentials', 'a_viewer', 'viewers cannot see logins at all', v_n = 0, 'rows=' || v_n);
    select * into res from isolation_test.try('a_owner', format('insert into public.social_account_credentials (social_account_id, org_id, access_secret_id) values (%L, %L, gen_random_uuid())', v_cred_acct, v_a));
    perform isolation_test.record('social', 'social_account_credentials', 'a_owner', 'cannot write logins', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try('a_owner', 'delete from public.social_account_credentials');
    perform isolation_test.record('social', 'social_account_credentials', 'a_owner', 'cannot delete logins', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    v_n := isolation_test.count_as('b_owner', format('select count(*) from public.social_account_credentials where org_id = %L', v_a));
    perform isolation_test.record('social', 'social_account_credentials', 'b_owner', 'another workspace sees none of it', v_n = 0, 'rows=' || v_n);

    perform isolation_test.record('social', 'social_credentials_save', 'authenticated', 'cannot execute',
      not has_function_privilege('authenticated', 'public.social_credentials_save(uuid,text,text,timestamptz,text[],boolean)', 'execute'));
    perform isolation_test.record('social', 'social_credentials_load', 'authenticated', 'cannot execute',
      not has_function_privilege('authenticated', 'public.social_credentials_load(uuid)', 'execute'));
    perform isolation_test.record('social', 'social_credentials_load', 'anon', 'cannot execute',
      not has_function_privilege('anon', 'public.social_credentials_load(uuid)', 'execute'));
    perform isolation_test.record('social', 'social_credentials_load', 'service_role', 'can execute',
      has_function_privilege('service_role', 'public.social_credentials_load(uuid)', 'execute'));

    select * into v_row from public.social_credentials_load(v_cred_acct);
    perform isolation_test.record('social', 'social_credentials_load', 'postgres', 'returns what was saved',
      v_row.access_token = 'fixture-access-a' and v_row.refresh_token = 'fixture-refresh-a' and v_row.scopes = array['scope-a'], coalesce(v_row.access_token, 'NULL'));
    select count(*) into v_n from vault.secrets where secret in ('fixture-access-a', 'fixture-refresh-a');
    perform isolation_test.record('social', 'social_account_credentials', 'postgres', 'tokens are stored encrypted, not as plain text', v_n = 0, 'plain rows=' || v_n);
    select org_id into v_org_of_cred from public.social_account_credentials where social_account_id = v_cred_acct;
    perform isolation_test.record('social', 'social_account_credentials', 'postgres', 'workspace comes from the account row', v_org_of_cred = v_a);

    -- A refresh without a new refresh token keeps the old one; a fresh connection without one drops it.
    perform public.social_credentials_save(v_cred_acct, 'rotated-access', null, now() + interval '2 hours', null, false);
    select * into v_row from public.social_credentials_load(v_cred_acct);
    perform isolation_test.record('social', 'social_credentials_save', 'postgres', 'refresh keeps the old refresh token',
      v_row.access_token = 'rotated-access' and v_row.refresh_token = 'fixture-refresh-a', coalesce(v_row.refresh_token, 'NULL'));
    perform public.social_credentials_save(v_cred_acct, 'reconnected-access', null, now() + interval '2 hours', null, true);
    select * into v_row from public.social_credentials_load(v_cred_acct);
    select count(*) into v_n from vault.decrypted_secrets where decrypted_secret = 'fixture-refresh-a';
    perform isolation_test.record('social', 'social_credentials_save', 'postgres', 'a fresh connection drops the old refresh token',
      v_row.access_token = 'reconnected-access' and v_row.refresh_token is null and v_n = 0, 'left=' || v_n);

    select * into res from isolation_test.try('postgres', format('select public.social_credentials_save(%L, ''x'', null, null, null, true)', gen_random_uuid()));
    perform isolation_test.record('social', 'social_credentials_save', 'postgres', 'refuses an unknown account', res.msg like '%not found%', coalesce(res.msg, 'ACCEPTED'));

    -- Removing a channel removes its login (rows and Vault secrets).
    -- 'disconnected' does not use one of the workspace's channel slots (the earlier plan-limit test filled them).
    insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name, status)
      values (v_a, v_brand, 'direct', 'cleanup-1', 'linkedin', 'Cleanup', 'disconnected') returning id into v_tmp;
    perform public.social_credentials_save(v_tmp, 'cleanup-access', 'cleanup-refresh', now() + interval '1 hour', null, true);
    select count(*) into v_secrets from vault.secrets where name like '%' || v_tmp::text || '%';
    delete from public.social_accounts where id = v_tmp;
    select count(*) into v_n from vault.secrets where name like '%' || v_tmp::text || '%';
    perform isolation_test.record('social', 'social_account_credentials', 'postgres', 'deleting a channel deletes its stored login',
      v_secrets = 2 and v_n = 0 and not exists (select 1 from public.social_account_credentials where social_account_id = v_tmp), 'before=' || v_secrets || ' after=' || v_n);

    perform isolation_test.record('social', 'retired tables', 'postgres', 'hand-made edge function tables are gone',
      to_regclass('public.social_connections') is null and to_regclass('public.oauth_states') is null);
  end;

  -- Meta pending selections: server-only, single use, expire, and never leave a token behind
  declare
    v_pid uuid;
    v_tok text;
    v_got record;
    v_left int;
  begin
    select * into res from isolation_test.try('a_owner', 'select user_token_secret_id from public.oauth_pending_pages');
    perform isolation_test.record('social', 'oauth_pending_pages', 'a_owner', 'cannot read the token reference', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    v_n := isolation_test.count_as('a_owner', 'select count(id) from public.oauth_pending_pages');
    perform isolation_test.record('social', 'oauth_pending_pages', 'a_owner', 'owner sees that a choice is pending, in own workspace', v_n >= 1, 'rows=' || v_n);
    v_n := isolation_test.count_as('a_viewer', 'select count(*) from public.oauth_pending_pages');
    perform isolation_test.record('social', 'oauth_pending_pages', 'a_viewer', 'viewers see none', v_n = 0, 'rows=' || v_n);
    v_n := isolation_test.count_as('b_owner', format('select count(*) from public.oauth_pending_pages where org_id = %L', v_a));
    perform isolation_test.record('social', 'oauth_pending_pages', 'b_owner', 'another workspace sees none of it', v_n = 0, 'rows=' || v_n);
    select * into res from isolation_test.try('a_owner', format('insert into public.oauth_pending_pages (org_id, user_id, brand_id, platform, user_token_secret_id, expires_at) values (%L, %L, %L, ''facebook'', gen_random_uuid(), now() + interval ''1 hour'')', v_a, v_owner, v_brand));
    perform isolation_test.record('social', 'oauth_pending_pages', 'a_owner', 'cannot write rows', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try('a_owner', 'delete from public.oauth_pending_pages');
    perform isolation_test.record('social', 'oauth_pending_pages', 'a_owner', 'cannot delete rows', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

    -- the functions are for the server only
    perform isolation_test.record('social', 'meta_pending_create', 'authenticated', 'cannot execute',
      not has_function_privilege('authenticated', 'public.meta_pending_create(uuid,uuid,uuid,text,text)', 'execute'));
    perform isolation_test.record('social', 'meta_pending_get', 'authenticated', 'cannot execute',
      not has_function_privilege('authenticated', 'public.meta_pending_get(uuid,uuid,uuid)', 'execute'));
    perform isolation_test.record('social', 'meta_pending_claim', 'anon', 'cannot execute',
      not has_function_privilege('anon', 'public.meta_pending_claim(uuid,uuid,uuid)', 'execute'));
    perform isolation_test.record('social', 'meta_pending_purge', 'authenticated', 'cannot execute',
      not has_function_privilege('authenticated', 'public.meta_pending_purge(int)', 'execute'));
    perform isolation_test.record('social', 'meta_pending_create', 'service_role', 'can execute',
      has_function_privilege('service_role', 'public.meta_pending_create(uuid,uuid,uuid,text,text)', 'execute'));

    -- create, read back, and the token is encrypted at rest
    v_pid := public.meta_pending_create(v_a, v_owner, v_brand, 'facebook', 'pending-plain-token');
    select * into v_got from public.meta_pending_get(v_pid, v_a, v_owner);
    perform isolation_test.record('social', 'meta_pending_get', 'postgres', 'returns the token to its owner', v_got.user_token = 'pending-plain-token' and v_got.platform = 'facebook', coalesce(v_got.platform, 'NULL'));
    select count(*) into v_n from vault.secrets where secret = 'pending-plain-token';
    perform isolation_test.record('social', 'oauth_pending_pages', 'postgres', 'the token is stored encrypted, not as plain text', v_n = 0, 'plain rows=' || v_n);

    -- only the person who started it, in the same workspace, can read or use it
    select count(*) into v_n from public.meta_pending_get(v_pid, v_a, isolation_test.id('a_admin'));
    perform isolation_test.record('social', 'meta_pending_get', 'postgres', 'another person in the workspace gets nothing', v_n = 0, 'rows=' || v_n);
    select count(*) into v_n from public.meta_pending_get(v_pid, isolation_test.id('org_b'), v_owner);
    perform isolation_test.record('social', 'meta_pending_get', 'postgres', 'another workspace gets nothing', v_n = 0, 'rows=' || v_n);
    perform isolation_test.record('social', 'meta_pending_claim', 'postgres', 'a stranger cannot claim it', not public.meta_pending_claim(v_pid, v_a, isolation_test.id('a_admin')));

    -- single use, and the token goes with the row
    perform isolation_test.record('social', 'meta_pending_claim', 'postgres', 'the owner claims it once', public.meta_pending_claim(v_pid, v_a, v_owner));
    perform isolation_test.record('social', 'meta_pending_claim', 'postgres', 'it cannot be claimed twice', not public.meta_pending_claim(v_pid, v_a, v_owner));
    select count(*) into v_left from vault.decrypted_secrets where decrypted_secret = 'pending-plain-token';
    perform isolation_test.record('social', 'oauth_pending_pages', 'postgres', 'claiming it deletes the token', v_left = 0, 'left=' || v_left);

    -- expiry: an expired choice is unreadable, unclaimable, and purged with its token
    v_pid := public.meta_pending_create(v_a, v_owner, v_brand, 'instagram', 'expiring-token');
    update public.oauth_pending_pages set expires_at = now() - interval '1 minute' where id = v_pid;
    select count(*) into v_n from public.meta_pending_get(v_pid, v_a, v_owner);
    perform isolation_test.record('social', 'meta_pending_get', 'postgres', 'an expired choice is not readable', v_n = 0, 'rows=' || v_n);
    perform isolation_test.record('social', 'meta_pending_claim', 'postgres', 'an expired choice cannot be claimed', not public.meta_pending_claim(v_pid, v_a, v_owner));
    v_n := public.meta_pending_purge(100);
    select count(*) into v_left from vault.decrypted_secrets where decrypted_secret = 'expiring-token';
    perform isolation_test.record('social', 'meta_pending_purge', 'postgres', 'purge removes expired rows and their tokens', v_n >= 1 and v_left = 0 and not exists (select 1 from public.oauth_pending_pages where id = v_pid), 'purged=' || v_n || ' left=' || v_left);

    -- inputs are checked
    select * into res from isolation_test.try('postgres', format('select public.meta_pending_create(%L, %L, %L, ''linkedin'', ''t'')', v_a, v_owner, v_brand));
    perform isolation_test.record('social', 'meta_pending_create', 'postgres', 'refuses a platform that is not Meta', res.msg like '%unknown Meta platform%', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try('postgres', format('select public.meta_pending_create(%L, %L, %L, ''facebook'', ''t'')', v_a, v_owner, gen_random_uuid()));
    perform isolation_test.record('social', 'meta_pending_create', 'postgres', 'refuses a brand from another workspace', res.msg like '%brand not found%', coalesce(res.msg, 'ACCEPTED'));
    select count(*) into v_left from vault.secrets where name like 'meta_pending:%' and id not in (select user_token_secret_id from public.oauth_pending_pages);
    perform isolation_test.record('social', 'meta_pending_create', 'postgres', 'a refused call leaves no orphan token', v_left = 0, 'orphans=' || v_left);
  end;

  -- Server-only functions
  perform isolation_test.record('engine', 'claim_due_posts', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.claim_due_posts(int)', 'execute'));
  perform isolation_test.record('engine', 'rescue_stuck_posts', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.rescue_stuck_posts(int)', 'execute'));
  perform isolation_test.record('social', 'consume_connect_state', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'public.consume_connect_state(text)', 'execute'));
  perform isolation_test.record('engine', 'claim_due_posts', 'service_role', 'can execute',
    has_function_privilege('service_role', 'public.claim_due_posts(int)', 'execute'));

  -- A stranger cannot read org A's posts or accounts (matrix covers every command; spot check the secret caption)
  v_n := isolation_test.count_as('b_owner', 'select count(*) from public.scheduled_posts where caption = ''Org A secret caption''');
  perform isolation_test.record('posts', 'scheduled_posts', 'b_owner', 'cannot read org A captions', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', 'select count(*) from public.scheduled_posts where caption = ''Org A secret caption''');
  perform isolation_test.record('posts', 'scheduled_posts', 'a_viewer', 'member can read org captions', v_n = 1, 'rows=' || v_n);
  update public.plan_limits set value = 1 where plan_id = 'trial' and key = 'maker_checker';
end;
$$;


-- C10. Research and strategy (P06) --------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_brand_b uuid := isolation_test.id('brand_b');
  v_user uuid := isolation_test.id('a_owner');
  v_sig_a uuid := isolation_test.id('sig_a');
  v_sig_b uuid := isolation_test.id('sig_b');
  v_s1 uuid := isolation_test.id('strat_a');
  v_cand uuid := isolation_test.id('cand_a');
  res record; v_job uuid; v_row uuid; v_job2 uuid; v_row2 uuid; v_job3 uuid; v_row3 uuid; v_msg text; v_s2 uuid; v_n int; v_n2 int; v_status text; v_status2 text; v_jobs_before int; v_comp uuid;
begin
  -- Starting a job creates the job row AND its placeholder row together
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_job(%L, %L, %L, %L, ''{}''::jsonb)', 'intelligence.generate', v_a, v_brand_a, v_user));
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'intelligence job starts', res.state is null, coalesce(res.msg, ''));
  select job_id, row_id into v_job, v_row from public.start_content_job('intelligence.generate', v_a, v_brand_a, v_user, '{}'::jsonb);
  select count(*) into v_n from public.jobs where id = v_job and kind = 'intelligence.generate' and status = 'queued' and org_id = v_a;
  select count(*) into v_n2 from public.intelligence_reports where id = v_row and job_id = v_job and status = 'processing' and org_id = v_a and brand_id = v_brand_a;
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'job and placeholder exist together and are linked', v_n = 1 and v_n2 = 1, 'job=' || v_n || ' report=' || v_n2);

  select job_id, row_id into v_job, v_row from public.start_content_job('trends.scan', v_a, v_brand_a, v_user, '{"sources":["Reddit","YouTube"]}'::jsonb);
  select count(*) into v_n from public.trend_runs where id = v_row and job_id = v_job and sources_requested = array['Reddit','YouTube'];
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'trend scan records the chosen sources', v_n = 1, 'rows=' || v_n);

  select * into res from isolation_test.try('postgres', format('select * from public.start_content_job(%L, %L, %L, %L, ''{"sources":["Myspace"]}''::jsonb)', 'trends.scan', v_a, v_brand_a, v_user));
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'unknown trend source refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Strategy: signals must belong to the same brand; nothing is created when a check fails
  select job_id, row_id into v_job, v_s2 from public.start_content_job('strategy.generate', v_a, v_brand_a, v_user,
    jsonb_build_object('scope', 'month', 'platform', 'linkedin', 'content_type', 'post', 'signal_ids', jsonb_build_array(v_sig_a)));
  select count(*) into v_n from public.strategies where id = v_s2 and job_id = v_job and status = 'processing' and scope = 'month' and platform = 'linkedin' and source_signal_ids = array[v_sig_a];
  select count(*) into v_n2 from public.strategy_signals where strategy_id = v_s2 and signal_id = v_sig_a;
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'strategy placeholder keeps scope, platform and linked signals', v_n = 1 and v_n2 = 1, 'strategy=' || v_n || ' links=' || v_n2);
  select source_signals_snapshot->0->>'topic' into v_status from public.strategies where id = v_s2;
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'strategy keeps a snapshot of its source signals', v_status = 'Org A secret topic', 'topic=' || coalesce(v_status, '-'));

  select count(*) into v_jobs_before from public.jobs where org_id = v_a;
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_job(%L, %L, %L, %L, %L::jsonb)', 'strategy.generate', v_a, v_brand_a, v_user,
    jsonb_build_object('scope', 'week', 'signal_ids', jsonb_build_array(v_sig_b))::text));
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'another workspace''s signal is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.jobs where org_id = v_a;
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'a refused start leaves no orphan job', v_n = v_jobs_before, 'before=' || v_jobs_before || ' after=' || v_n);

  select * into res from isolation_test.try('postgres', format('select * from public.start_content_job(%L, %L, %L, %L, ''{"scope":"year"}''::jsonb)', 'strategy.generate', v_a, v_brand_a, v_user));
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'unknown scope refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  -- The goal the person chose is kept on the plan, and only a sensible one
  for v_status, v_msg in select * from (values
    ('{"goal":"leads","goal_target":25,"today":"2027-01-04"}', 'leads/25/2027-01-04'),
    ('{"goal":"","goal_target":25,"today":"2027-01-04"}', '/-/2027-01-04'),
    ('{"goal":"sales","goal_target":"25; drop","today":"2027-01-04"}', 'sales/-/2027-01-04'),
    ('{"goal":"sales","goal_target":-3,"today":"2027-02-31"}', 'sales/-/' || current_date)) t(i, o)
  loop
    select job_id, row_id into v_job2, v_row2 from public.start_content_job('strategy.generate', v_a, v_brand_a, v_user, v_status::jsonb);
    select goal || '/' || coalesce(goal_target::text, '-') || '/' || starts_on into v_status2 from public.strategies where id = v_row2;
    perform isolation_test.record('research', 'start_content_job', 'postgres', 'the goal, number and first day are kept: ' || v_msg, v_status2 = v_msg, coalesce(v_status2, '-'));
    delete from public.strategies where id = v_row2;
    delete from public.jobs where id = v_job2;
  end loop;
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_job(%L, %L, %L, %L, ''{"goal":"fame"}''::jsonb)', 'strategy.generate', v_a, v_brand_a, v_user));
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'unknown goal refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', 'update public.strategies set goal = ''sales'', goal_target = 1');
  perform isolation_test.record('strategy', 'strategies.goal', 'a_admin', 'the goal is set through the app only', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_job(%L, %L, %L, %L, ''{}''::jsonb)', 'intelligence.generate', v_a, v_brand_b, v_user));
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'brand from another workspace refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_job(%L, %L, %L, %L, ''{}''::jsonb)', 'rm.rf', v_a, v_brand_a, v_user));
  perform isolation_test.record('research', 'start_content_job', 'postgres', 'unknown job kind refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Only one approved strategy per brand
  update public.strategies set status = 'completed' where id = v_s2;
  select * into res from isolation_test.try('a_admin', format('select public.approve_strategy(%L)', v_s1));
  perform isolation_test.record('strategy', 'approve_strategy', 'a_admin', 'editor with Full access can approve', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_admin', format('select public.approve_strategy(%L)', v_s2));
  select status into v_status from public.strategies where id = v_s1;
  select status into v_status2 from public.strategies where id = v_s2;
  perform isolation_test.record('strategy', 'approve_strategy', 'a_admin', 'approving another strategy demotes the first', v_status = 'completed' and v_status2 = 'approved', 'first=' || v_status || ' second=' || v_status2);
  select count(*) into v_n from public.strategies where brand_id = v_brand_a and status = 'approved';
  perform isolation_test.record('strategy', 'approve_strategy', 'postgres', 'exactly one approved strategy per brand', v_n = 1, 'approved=' || v_n);
  select * into res from isolation_test.try('postgres', format('update public.strategies set status = ''approved'' where id = %L', v_s1));
  perform isolation_test.record('strategy', 'strategies', 'postgres', 'the database refuses two approved strategies', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('select public.approve_strategy(%L)', v_s1));
  perform isolation_test.record('strategy', 'approve_strategy', 'a_viewer', 'viewer cannot approve', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.approve_strategy(%L)', v_s1));
  perform isolation_test.record('strategy', 'approve_strategy', 'b_owner', 'stranger cannot approve', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('anon', format('select public.approve_strategy(%L)', v_s1));
  perform isolation_test.record('strategy', 'approve_strategy', 'anon', 'anonymous cannot approve', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.strategies set status = 'failed' where id = v_s1;
  select * into res from isolation_test.try('a_admin', format('select public.approve_strategy(%L)', v_s1));
  perform isolation_test.record('strategy', 'approve_strategy', 'a_admin', 'a failed strategy cannot be approved', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.strategies set status = 'completed' where id = v_s1;

  -- Signed-in users cannot write generated content directly
  select * into res from isolation_test.try('a_admin', format('update public.strategies set ai_summary = ''forged'' where id = %L', v_s1));
  perform isolation_test.record('strategy', 'strategies', 'a_admin', 'generated content cannot be edited from the browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- Signal scores stay in range
  select * into res from isolation_test.try('postgres', format('insert into public.trend_signals (org_id, brand_id, run_id, source, topic, relevance_score) values (%L, %L, (select id from public.trend_runs where org_id = %L limit 1), ''Reddit'', ''x'', 150)', v_a, v_brand_a, v_a));
  perform isolation_test.record('research', 'trend_signals', 'postgres', 'relevance score above 100 refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Competitor candidates: accept creates a competitor, once; reject closes it
  select * into res from isolation_test.try('a_viewer', format('select public.accept_competitor_candidate(%L)', v_cand));
  perform isolation_test.record('research', 'accept_competitor_candidate', 'a_viewer', 'viewer cannot accept', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.accept_competitor_candidate(%L)', v_cand));
  perform isolation_test.record('research', 'accept_competitor_candidate', 'b_owner', 'stranger cannot accept', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('select public.accept_competitor_candidate(%L)', v_cand));
  perform isolation_test.record('research', 'accept_competitor_candidate', 'a_admin', 'editor can accept', res.state is null, coalesce(res.msg, ''));
  select count(*) into v_n from public.competitors where org_id = v_a and brand_id = v_brand_a and name = 'Candidate A Inc' and website_url = 'https://candidate-a.example';
  perform isolation_test.record('research', 'competitors', 'postgres', 'accepted candidate became a competitor', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('a_admin', format('select public.accept_competitor_candidate(%L)', v_cand));
  perform isolation_test.record('research', 'accept_competitor_candidate', 'a_admin', 'cannot accept the same candidate twice', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.competitors where org_id = v_a and name = 'Candidate A Inc';
  perform isolation_test.record('research', 'competitors', 'postgres', 'no duplicate competitor created', v_n = 1, 'rows=' || v_n);
  insert into public.competitor_candidates (org_id, brand_id, name, website_url, reason) values (v_a, v_brand_a, 'Candidate Two', 'https://two.example', 'r') returning id into v_comp;
  select * into res from isolation_test.try('a_admin', format('select public.reject_competitor_candidate(%L)', v_comp));
  select status into v_status from public.competitor_candidates where id = v_comp;
  perform isolation_test.record('research', 'reject_competitor_candidate', 'a_admin', 'reject closes the candidate', res.state is null and v_status = 'rejected', coalesce(res.msg, 'status=' || v_status));

  -- Rescue: when a worker dies mid-job, the placeholder rows must not stay "processing" forever
  select job_id, row_id into v_job, v_row from public.start_content_job('intelligence.generate', v_a, v_brand_a, v_user, '{}'::jsonb);
  update public.jobs set status = 'running', started_at = now() - interval '40 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_job;
  select job_id, row_id into v_job2, v_row2 from public.start_content_job('strategy.generate', v_a, v_brand_a, v_user, '{"scope":"week"}'::jsonb);
  update public.jobs set status = 'running', started_at = now() - interval '40 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_job2;
  select job_id, row_id into v_job3, v_row3 from public.start_content_job('trends.scan', v_a, v_brand_a, v_user, '{}'::jsonb);
  update public.jobs set status = 'running', started_at = now() - interval '40 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_job3;
  perform public.rescue_stuck_jobs(10);
  select status, error_message into v_status, v_msg from public.intelligence_reports where id = v_row;
  perform isolation_test.record('research', 'rescue_stuck_jobs', 'postgres', 'stuck report is failed with a reason', v_status = 'failed' and length(coalesce(v_msg, '')) > 10, 'status=' || v_status);
  select status, error_detail into v_status, v_msg from public.strategies where id = v_row2;
  perform isolation_test.record('research', 'rescue_stuck_jobs', 'postgres', 'stuck strategy is failed with a reason', v_status = 'failed' and length(coalesce(v_msg, '')) > 10, 'status=' || v_status);
  select status, error_message into v_status, v_msg from public.trend_runs where id = v_row3;
  perform isolation_test.record('research', 'rescue_stuck_jobs', 'postgres', 'stuck trend run is failed with a reason', v_status = 'failed' and length(coalesce(v_msg, '')) > 10, 'status=' || v_status);
  -- a finished report is never touched by the rescue
  select count(*) into v_n from public.intelligence_reports where org_id = v_a and status = 'completed';
  perform isolation_test.record('research', 'rescue_stuck_jobs', 'postgres', 'completed reports are left alone', v_n >= 1, 'completed=' || v_n);

  -- Who can call what
  perform isolation_test.record('research', 'start_content_job', 'authenticated', 'cannot execute (server only)', not has_function_privilege('authenticated', 'public.start_content_job(text,uuid,uuid,uuid,jsonb)', 'execute'));
  perform isolation_test.record('research', 'start_content_job', 'service_role', 'can execute', has_function_privilege('service_role', 'public.start_content_job(text,uuid,uuid,uuid,jsonb)', 'execute'));
  perform isolation_test.record('strategy', 'approve_strategy', 'authenticated', 'can execute (checks access inside)', has_function_privilege('authenticated', 'public.approve_strategy(uuid)', 'execute'));
  perform isolation_test.record('strategy', 'approve_strategy', 'anon', 'cannot execute', not has_function_privilege('anon', 'public.approve_strategy(uuid)', 'execute'));

  -- A stranger cannot read org A's research (matrix covers every command; spot check the secret text)
  v_n := isolation_test.count_as('b_owner', 'select count(*) from public.intelligence_reports where sections::text like ''%Org A secret%''');
  perform isolation_test.record('research', 'intelligence_reports', 'b_owner', 'cannot read org A reports', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', 'select count(*) from public.intelligence_reports where sections::text like ''%Org A secret%''');
  perform isolation_test.record('research', 'intelligence_reports', 'a_viewer', 'member can read org reports', v_n = 1, 'rows=' || v_n);
end;
$$;


-- C11. Trend Alerts (P06b) ----------------------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_brand uuid := isolation_test.id('brand_a');
  v_user uuid := isolation_test.id('a_owner');
  v_w uuid := isolation_test.id('watch_a');
  v_ev uuid := isolation_test.id('event_a');
  v_rule uuid := isolation_test.id('rule_a');
  res record; v_n int; v_status text; v_w2 uuid; v_job uuid; v_run uuid; v_refused text; v_next timestamptz; v_notice uuid; i int; v_org2 uuid; v_msg text;
begin
  -- Creating watches needs Full/Edit access to trend_alerts; a stranger and a viewer cannot
  select * into res from isolation_test.try('a_admin', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources) values (%L, %L, ''Admin watch'', array[''cobots''], array[''Google News''])', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'a_admin', 'editor can create a watch', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_viewer', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources) values (%L, %L, ''Viewer watch'', array[''x''], array[''Google News''])', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'a_viewer', 'viewer cannot create a watch', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources) values (%L, %L, ''Hack'', array[''x''], array[''Google News''])', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'b_owner', 'stranger cannot create a watch in another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- Shape rules
  select * into res from isolation_test.try('postgres', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources) values (%L, %L, ''x'', ''{}'', array[''Google News''])', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'postgres', 'a watch needs at least one keyword', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources) values (%L, %L, ''x'', array[''k''], array[''Myspace''])', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'postgres', 'unknown source refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources, frequency_minutes) values (%L, %L, ''x'', array[''k''], array[''Google News''], 5)', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'postgres', 'check every 5 minutes refused (minimum 30)', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources, monthly_budget_credits) values (%L, %L, ''x'', array[''k''], array[''Google News''], 0)', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'postgres', 'a watch must have a budget (never unattended and uncapped)', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources, rss_feeds) values (%L, %L, ''x'', array[''k''], array[''RSS''], array[''ftp://x.example/feed''])', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'postgres', 'feed addresses must be https/http', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Plan limit on watches (trial = 10). Org A already has the fixture + admin watch.
  select count(*) into v_n from public.trend_watches where org_id = v_a;
  for i in v_n + 1 .. 10 loop
    insert into public.trend_watches (org_id, brand_id, name, keywords, sources) values (v_a, v_brand, 'filler ' || i, array['k'], array['Google News']);
  end loop;
  select * into res from isolation_test.try('postgres', format('insert into public.trend_watches (org_id, brand_id, name, keywords, sources) values (%L, %L, ''eleventh'', array[''k''], array[''Google News''])', v_a, v_brand));
  perform isolation_test.record('alerts', 'trend_watches', 'postgres', 'plan limit refuses the 11th watch', res.msg like '%Plan limit%', coalesce(res.msg, 'ACCEPTED'));
  delete from public.trend_watches where org_id = v_a and name like 'filler %';

  -- Server-owned fields cannot be written from the browser
  select id into v_w2 from public.trend_watches where org_id = v_a and name = 'Admin watch';
  select * into res from isolation_test.try('a_admin', format('update public.trend_watches set spent_credits_month = 0, next_run_at = now() + interval ''1 day'' where id = %L', v_w2));
  perform isolation_test.record('alerts', 'trend_watches', 'a_admin', 'browser cannot write spend or schedule fields', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('update public.trend_watches set status = ''budget_paused'' where id = %L', v_w2));
  perform isolation_test.record('alerts', 'trend_watches', 'a_admin', 'browser cannot set budget_paused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('update public.trend_watches set status = ''paused'', name = ''Renamed'', keywords = array[''a'',''b''], monthly_budget_credits = 20 where id = %L', v_w2));
  perform isolation_test.record('alerts', 'trend_watches', 'a_admin', 'editor can pause and edit a watch', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_viewer', format('update public.trend_watches set name = ''pwned'' where id = %L', v_w2));
  perform isolation_test.record('alerts', 'trend_watches', 'a_viewer', 'viewer cannot edit a watch', res.state = '42501' or coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));

  -- Starting a run: job and run together; one at a time; paused watches do not run
  update public.trend_watches set status = 'active', spent_credits_month = 0, monthly_budget_credits = 20 where id = v_w2;
  select job_id, run_id, refused into v_job, v_run, v_refused from public.start_watch_run(v_w2, 'manual', v_user);
  select count(*) into v_n from public.jobs j join public.trend_watch_runs r on r.job_id = j.id where j.id = v_job and r.id = v_run and j.kind = 'alerts.run' and r.status = 'running' and r.trigger = 'manual';
  perform isolation_test.record('alerts', 'start_watch_run', 'postgres', 'a run starts with its job, linked', v_job is not null and v_n = 1 and v_refused is null, 'refused=' || coalesce(v_refused, '-') || ' linked=' || v_n);
  select refused into v_refused from public.start_watch_run(v_w2, 'manual', v_user);
  perform isolation_test.record('alerts', 'start_watch_run', 'postgres', 'a second run while one is running is refused', v_refused = 'running', 'refused=' || coalesce(v_refused, '-'));
  update public.trend_watch_runs set status = 'done' where id = v_run;
  update public.trend_watches set status = 'paused' where id = v_w2;
  select refused into v_refused from public.start_watch_run(v_w2, 'manual', v_user);
  perform isolation_test.record('alerts', 'start_watch_run', 'postgres', 'a paused watch does not run', v_refused = 'paused', 'refused=' || coalesce(v_refused, '-'));

  -- Budget: spending past the monthly budget stops the watch; a new month starts it again
  update public.trend_watches set status = 'active', spent_credits_month = 0, monthly_budget_credits = 10 where id = v_w2;
  select public.record_watch_spend(v_w2, 6) into v_status;
  perform isolation_test.record('alerts', 'record_watch_spend', 'postgres', 'under budget keeps running', v_status = 'active', 'status=' || v_status);
  select public.record_watch_spend(v_w2, 5) into v_status;
  perform isolation_test.record('alerts', 'record_watch_spend', 'postgres', 'reaching the budget stops the watch', v_status = 'budget_paused', 'status=' || v_status);
  select refused into v_refused from public.start_watch_run(v_w2, 'schedule', null);
  perform isolation_test.record('alerts', 'start_watch_run', 'postgres', 'a budget-paused watch does not run', v_refused in ('paused', 'budget'), 'refused=' || coalesce(v_refused, '-'));
  update public.trend_watches set month_key = '2020-01' where id = v_w2;
  select job_id, refused into v_job, v_refused from public.start_watch_run(v_w2, 'schedule', null);
  select status, spent_credits_month into v_status, v_n from public.trend_watches where id = v_w2;
  perform isolation_test.record('alerts', 'start_watch_run', 'postgres', 'a new month resets spend and restarts a budget-paused watch', v_job is not null and v_status = 'active' and v_n = 0, 'status=' || v_status || ' spent=' || v_n || ' refused=' || coalesce(v_refused, '-'));
  update public.trend_watch_runs set status = 'done' where watch_id = v_w2;

  -- Scheduling: only due, active, in-budget watches are claimed, each once
  update public.trend_watches set status = 'paused' where org_id = v_a;
  update public.trend_watches set status = 'active', next_run_at = now() - interval '1 minute', spent_credits_month = 0, monthly_budget_credits = 50 where id = v_w2;
  select count(*) into v_n from public.claim_due_watches(10);
  perform isolation_test.record('alerts', 'claim_due_watches', 'postgres', 'a due watch is claimed', v_n = 1, 'claimed=' || v_n);
  select next_run_at into v_next from public.trend_watches where id = v_w2;
  perform isolation_test.record('alerts', 'claim_due_watches', 'postgres', 'next run moves forward by the chosen frequency', v_next > now() + interval '30 minutes', 'next=' || v_next);
  select count(*) into v_n from public.claim_due_watches(10);
  perform isolation_test.record('alerts', 'claim_due_watches', 'postgres', 'it is not claimed twice', v_n = 0, 'claimed=' || v_n);
  update public.trend_watch_runs set status = 'done' where watch_id = v_w2;
  update public.trend_watches set next_run_at = now() + interval '3 hours' where id = v_w2;
  select count(*) into v_n from public.claim_due_watches(10);
  perform isolation_test.record('alerts', 'claim_due_watches', 'postgres', 'a watch that is not due is left alone', v_n = 0, 'claimed=' || v_n);
  update public.trend_watches set next_run_at = now() - interval '1 minute', spent_credits_month = 50 where id = v_w2;
  select count(*) into v_n from public.claim_due_watches(10);
  select status into v_status from public.trend_watches where id = v_w2;
  perform isolation_test.record('alerts', 'claim_due_watches', 'postgres', 'an over-budget watch is not run and is marked budget_paused', v_n = 0 and v_status = 'budget_paused', 'claimed=' || v_n || ' status=' || v_status);

  -- Rescue: a stuck alerts.run fails its run row too
  update public.trend_watches set status = 'active', spent_credits_month = 0, month_key = to_char(now() at time zone 'utc', 'YYYY-MM') where id = v_w2;
  select job_id, run_id into v_job, v_run from public.start_watch_run(v_w2, 'manual', v_user);
  update public.jobs set status = 'running', started_at = now() - interval '40 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_job;
  perform public.rescue_stuck_jobs(10);
  select status, error_message into v_status, v_msg from public.trend_watch_runs where id = v_run;
  perform isolation_test.record('alerts', 'rescue_stuck_jobs', 'postgres', 'a stuck run is failed with a reason', v_status = 'failed' and length(coalesce(v_msg, '')) > 10, 'status=' || v_status);

  -- Alert rules
  select * into res from isolation_test.try('a_admin', format('insert into public.trend_rules (org_id, watch_id, name, channel, target) values (%L, %L, ''to slack'', ''slack'', ''https://hooks.slack.com/services/T/B/x'')', v_a, v_w));
  perform isolation_test.record('alerts', 'trend_rules', 'a_admin', 'editor can add a Slack rule', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_rules (org_id, watch_id, name, channel, target) values (%L, %L, ''bad'', ''slack'', ''http://insecure.example'')', v_a, v_w));
  perform isolation_test.record('alerts', 'trend_rules', 'postgres', 'Slack and webhook targets must be https', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_rules (org_id, watch_id, name, channel) values (%L, %L, ''bad'', ''webhook'')', v_a, v_w));
  perform isolation_test.record('alerts', 'trend_rules', 'postgres', 'a webhook rule needs a target', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_rules (org_id, watch_id, name, channel) values (%L, %L, ''bad'', ''email'')', v_a, v_w));
  perform isolation_test.record('alerts', 'trend_rules', 'postgres', 'email is not offered until it is set up', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('insert into public.trend_rules (org_id, watch_id, name, channel) values (%L, %L, ''v'', ''in_app'')', v_a, v_w));
  perform isolation_test.record('alerts', 'trend_rules', 'a_viewer', 'viewer cannot add a rule', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_rules (org_id, watch_id, name, channel) values (%L, %L, ''other org watch'', ''in_app'')', isolation_test.id('org_b'), v_w));
  perform isolation_test.record('alerts', 'trend_rules', 'postgres', 'a rule cannot point at another workspace''s watch', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- One delivery per story and rule; one stored mention per link
  select * into res from isolation_test.try('postgres', format('insert into public.trend_deliveries (org_id, event_id, rule_id, channel, status) values (%L, %L, %L, ''in_app'', ''sent'')', v_a, v_ev, v_rule));
  perform isolation_test.record('alerts', 'trend_deliveries', 'postgres', 'a story is delivered once per rule', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.trend_mentions (org_id, watch_id, run_id, source, title, url, url_hash) values (%L, %L, isolation_test.id(''wrun_a''), ''Google News'', ''dup'', ''https://a.example/1'', %L)', v_a, v_w, repeat('a', 64)));
  perform isolation_test.record('alerts', 'trend_mentions', 'postgres', 'a link is stored once per watch (seen links are skipped later)', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));

  -- Notifications: private to the person they are for
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.notifications where org_id = %L and type = ''trend_alert''', v_a));
  perform isolation_test.record('alerts', 'notifications', 'a_owner', 'owner sees their own notification', v_n = 1, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_admin', format('select count(*) from public.notifications where org_id = %L and type = ''trend_alert''', v_a));
  perform isolation_test.record('alerts', 'notifications', 'a_admin', 'a teammate does not see someone else''s notification', v_n = 0, 'rows=' || v_n);
  select id into v_notice from public.notifications where org_id = v_a and user_id = v_user limit 1;
  select * into res from isolation_test.try('a_owner', format('update public.notifications set read_at = now() where id = %L', v_notice));
  perform isolation_test.record('alerts', 'notifications', 'a_owner', 'owner can mark their notification read', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_owner', format('update public.notifications set title = ''forged'' where id = %L', v_notice));
  perform isolation_test.record('alerts', 'notifications', 'a_owner', 'notification text cannot be edited from the browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- Who can call what
  perform isolation_test.record('alerts', 'start_watch_run', 'authenticated', 'cannot execute (server only)', not has_function_privilege('authenticated', 'public.start_watch_run(uuid,text,uuid)', 'execute'));
  perform isolation_test.record('alerts', 'claim_due_watches', 'authenticated', 'cannot execute (server only)', not has_function_privilege('authenticated', 'public.claim_due_watches(int)', 'execute'));
  perform isolation_test.record('alerts', 'record_watch_spend', 'authenticated', 'cannot execute (server only)', not has_function_privilege('authenticated', 'public.record_watch_spend(uuid,int)', 'execute'));
  perform isolation_test.record('alerts', 'claim_due_watches', 'service_role', 'can execute', has_function_privilege('service_role', 'public.claim_due_watches(int)', 'execute'));

  -- A stranger cannot read org A's alerts (the matrix covers every command; spot check the secret text)
  v_n := isolation_test.count_as('b_owner', 'select count(*) from public.trend_events where title like ''Org A secret%''');
  perform isolation_test.record('alerts', 'trend_events', 'b_owner', 'cannot read org A stories', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', 'select count(*) from public.trend_events where title like ''Org A secret%''');
  perform isolation_test.record('alerts', 'trend_events', 'a_viewer', 'member can read org stories', v_n = 1, 'rows=' || v_n);
end;
$$;

-- C12. Content studio (P07a) ----------------------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_brand_b uuid := isolation_test.id('brand_b');
  v_user uuid := isolation_test.id('a_owner');
  v_sig_b uuid := isolation_test.id('sig_b');
  v_done uuid := isolation_test.id('studio_a');
  v_studio_b uuid := isolation_test.id('studio_b');
  res record; v_job uuid; v_row uuid; v_job2 uuid; v_n int; v_n2 int; v_before int; v_status text; v_item uuid; v_item2 uuid;
  v_brief jsonb := jsonb_build_object('topic', 'Spring launch', 'platform', 'instagram', 'aspect_ratio', '4:5', 'style_id', 'editorial-photo', 'model', 'gpt-image-1-mini', 'variant_count', 2);
begin
  -- A brief creates the job and the studio row together
  select job_id, row_id into v_job, v_row from public.start_studio_job('studio.brief', v_a, v_brand_a, v_user, v_brief);
  select count(*) into v_n from public.jobs where id = v_job and kind = 'studio.brief' and status = 'queued' and org_id = v_a;
  select count(*) into v_n2 from public.studio_jobs where id = v_row and job_id = v_job and status = 'drafting' and org_id = v_a and variant_count = 2;
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'brief creates job and studio row together', v_n = 1 and v_n2 = 1, 'job=' || v_n || ' studio=' || v_n2);

  select * into res from isolation_test.try('a_owner', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.brief', v_a, v_brand_a, v_user, v_brief::text));
  perform isolation_test.record('studio', 'start_studio_job', 'a_owner', 'browsers cannot call it directly', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select count(*) into v_before from public.jobs where org_id = v_a;
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.brief', v_a, v_brand_b, v_user, v_brief::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'brand from another workspace refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.brief', v_a, v_brand_a, v_user,
    (v_brief || jsonb_build_object('source_kind', 'trend', 'signal_id', v_sig_b))::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'another workspace''s trend refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.brief', v_a, v_brand_a, v_user,
    (v_brief || jsonb_build_object('post_type', 'carousel', 'slide_count', 12))::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'carousel over 8 slides refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.brief', v_a, v_brand_a, v_user,
    (v_brief || jsonb_build_object('reference_media_path', 'org/' || v_b || '/brand/x/ref.jpg'))::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'reference image from another workspace refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.jobs where org_id = v_a;
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'a refused start leaves no orphan job', v_n = v_before, 'before=' || v_before || ' after=' || v_n);

  -- Generation: not while drafting; once ready it claims the row; a second one is refused while it runs
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.generate', v_a, v_brand_a, v_user,
    jsonb_build_object('studio_job_id', v_row)::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'generate refused while the brief is still drafting', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.studio_jobs set status = 'draft_ready', image_prompt = 'A desk by a window. Editorial photography.' where id = v_row;
  select job_id into v_job2 from public.start_studio_job('studio.generate', v_a, v_brand_a, v_user, jsonb_build_object('studio_job_id', v_row));
  select status into v_status from public.studio_jobs where id = v_row and job_id = v_job2;
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'generate claims the studio row', v_status = 'generating', coalesce(v_status, 'no row'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.generate', v_a, v_brand_a, v_user,
    jsonb_build_object('studio_job_id', v_row)::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'a second generation is refused while one runs', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.generate', v_a, v_brand_a, v_user,
    jsonb_build_object('studio_job_id', v_studio_b)::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'another workspace''s studio job refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.generate', v_a, v_brand_a, v_user,
    jsonb_build_object('studio_job_id', v_done, 'slide', 2)::text));
  perform isolation_test.record('studio', 'start_studio_job', 'postgres', 'a slide on a single post is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Rescue fails the studio row of a dead job and returns its credits
  perform public.credits_grant(v_a, 50, 'c12-grant');
  perform public.credits_reserve(v_a, v_user, v_job2, 5, 'reserve');
  update public.jobs set status = 'running', started_at = now() - interval '30 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_job2;
  perform public.rescue_stuck_jobs(10);
  select status into v_status from public.studio_jobs where id = v_row;
  select count(*) into v_n from public.credit_ledger where job_id = v_job2 and kind = 'release';
  perform isolation_test.record('studio', 'rescue_stuck_jobs', 'postgres', 'a dead generation fails the studio row and returns credits', v_status = 'failed' and v_n = 1, 'status=' || coalesce(v_status, '-') || ' releases=' || v_n);

  -- Save to content: access, state and no duplicates
  select * into res from isolation_test.try('a_viewer', format('select public.save_studio_to_content(%L, 0)', v_done));
  perform isolation_test.record('studio', 'save_studio_to_content', 'a_viewer', 'viewer cannot save', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.save_studio_to_content(%L, 0)', v_done));
  perform isolation_test.record('studio', 'save_studio_to_content', 'b_owner', 'another workspace cannot save', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 5)', v_done));
  perform isolation_test.record('studio', 'save_studio_to_content', 'a_owner', 'a variant that does not exist is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_row));
  perform isolation_test.record('studio', 'save_studio_to_content', 'a_owner', 'an unfinished job cannot be saved', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_done));
  perform isolation_test.record('studio', 'save_studio_to_content', 'a_owner', 'owner saves a finished job', res.state is null, coalesce(res.msg, ''));
  select content_item_id into v_item from public.studio_jobs where id = v_done;
  select count(*) into v_n from public.content_items where id = v_item and org_id = v_a and status = 'ready' and type = 'image' and studio_job_id = v_done;
  select count(*) into v_n2 from public.content_item_media where content_item_id = v_item and org_id = v_a and position = 0 and path like 'org/' || v_a || '/%';
  perform isolation_test.record('studio', 'save_studio_to_content', 'a_owner', 'creates a ready content item with its image', v_n = 1 and v_n2 = 1, 'item=' || v_n || ' media=' || v_n2);
  perform isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_done));
  select content_item_id into v_item2 from public.studio_jobs where id = v_done;
  select count(*) into v_n from public.content_items where studio_job_id = v_done;
  select count(*) into v_n2 from public.content_item_media where content_item_id = v_item;
  perform isolation_test.record('studio', 'save_studio_to_content', 'a_owner', 'saving again updates the same item', v_item = v_item2 and v_n = 1 and v_n2 = 1, 'items=' || v_n || ' media=' || v_n2);

  -- Storage paths must stay inside the workspace's own prefix
  select * into res from isolation_test.try('postgres', format('insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (%L, %L, 7, %L, %L)',
    v_a, v_item, 'image', 'org/' || v_b || '/brand/x/stolen.jpg'));
  perform isolation_test.record('studio', 'content_item_media', 'postgres', 'a path outside the workspace prefix is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Workspace looks: admins manage them, viewers cannot
  select * into res from isolation_test.try('a_admin', format('insert into public.style_presets (org_id, style_key, label, direction) values (%L, %L, %L, %L)', v_a, 'admin-look', 'Admin look', 'Soft light.'));
  perform isolation_test.record('studio', 'style_presets', 'a_admin', 'admin adds a workspace look', res.state is null and res.rows_affected = 1, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_viewer', format('insert into public.style_presets (org_id, style_key, label, direction) values (%L, %L, %L, %L)', v_a, 'viewer-look', 'Viewer look', 'Soft light.'));
  perform isolation_test.record('studio', 'style_presets', 'a_viewer', 'viewer cannot add a look', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Server-written tables cannot be written from a browser even by the owner
  select * into res from isolation_test.try('a_owner', format('update public.studio_jobs set status = %L where id = %L', 'done', v_row));
  perform isolation_test.record('studio', 'studio_jobs', 'a_owner', 'owner cannot change a studio job directly', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_owner', format('update public.content_items set status = %L where id = %L', 'published', v_item));
  perform isolation_test.record('studio', 'content_items', 'a_owner', 'owner cannot mark content published directly', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
end;
$$;

-- One idea for several platforms (20270103000076)
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a'); v_user uuid := isolation_test.id('a_owner');
  res record; v_job uuid; v_row uuid; v_car uuid; v_vid uuid; v_item uuid; v_li uuid; v_x uuid; v_n int; v_s jsonb; v_s2 jsonb; v_plan uuid; v_post uuid; bad jsonb;
  v_brief jsonb := jsonb_build_object('topic', 'Spring launch', 'platform', 'instagram', 'aspect_ratio', '4:5', 'style_id', 'own', 'look_text', '  warm film  ', 'model', 'gpt-image-1-mini', 'variant_count', 2,
    'also', '[{"platform":"linkedin","aspect_ratio":"1:1","hook":"smuggled","content_item_id":"x"},{"platform":"x","aspect_ratio":"4:5"}]'::jsonb);
  f text := 'org/' || isolation_test.id('org_a') || '/brand/x/studio/';
begin
  select job_id, row_id into v_job, v_row from public.start_studio_job('studio.brief', v_a, v_brand, v_user, v_brief);
  select versions, look into v_s, v_s2 from public.studio_jobs where id = v_row;
  perform isolation_test.record('versions', 'studio_jobs', 'postgres', 'the other platforms are kept, and nothing else that was sent',
    v_s = '[{"platform":"linkedin","aspect_ratio":"1:1"},{"platform":"x","aspect_ratio":"4:5"}]'::jsonb, v_s::text);
  perform isolation_test.record('versions', 'studio_jobs', 'postgres', 'the look in words is kept', v_s2 = '{"text":"warm film"}'::jsonb, v_s2::text);
  foreach bad in array array['[{"platform":"instagram"}]', '[{"platform":"x"},{"platform":"x"}]', '[{"platform":"myspace"}]', '[{"platform":"x","aspect_ratio":"7:1"}]', '"x"', '["x"]',
      '[{"platform":"x"},{"platform":"linkedin"},{"platform":"facebook"},{"platform":"youtube"},{"platform":"instagram"}]']::jsonb[] loop
    select * into res from isolation_test.try('postgres', format('select * from public.start_studio_job(%L, %L, %L, %L, %L::jsonb)', 'studio.brief', v_a, v_brand, v_user, v_brief || jsonb_build_object('also', bad)));
    perform isolation_test.record('versions', 'studio_jobs', 'postgres', 'refused: ' || left(bad::text, 60), res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  end loop;

  -- for a planned post: only the main one stands in for it
  insert into public.strategies (org_id, brand_id, status, scope, content_calendar) values (v_a, v_brand, 'completed', 'day', '[{"title":"Spring","platform":"instagram"}]') returning id into v_plan;
  select id into v_post from public.plan_posts where strategy_id = v_plan;
  update public.studio_jobs set status = 'done', plan_post_id = v_post, copy = '{"hook":"Main","body":"Main body"}',
    outputs = jsonb_build_array(jsonb_build_object('path', f || 'v.jpg', 'thumb_path', f || 'v-t.jpg', 'width', 1024, 'height', 1280,
      'fits', jsonb_build_object('1:1', jsonb_build_object('path', f || 'v-sq.jpg', 'thumb_path', f || 'v-sq-t.jpg', 'width', 1024, 'height', 1024)))),
    versions = '[{"platform":"linkedin","aspect_ratio":"1:1","hook":"A lesson","body":"Longer","hashtags":["#a"],"cta":"Call"},{"platform":"x","aspect_ratio":"4:5","hook":"Short","body":""}]'
  where id = v_row;
  select * into res from isolation_test.try('a_viewer', format('select public.save_studio_to_content(%L, 0)', v_row));
  perform isolation_test.record('versions', 'save_studio_to_content', 'a_viewer', 'viewer cannot save', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_row));
  select content_item_id, versions into v_item, v_s from public.studio_jobs where id = v_row;
  v_li := (v_s->0->>'content_item_id')::uuid; v_x := (v_s->1->>'content_item_id')::uuid;
  select count(*) into v_n from public.content_items where studio_job_id = v_row and org_id = v_a and brand_id = v_brand and status = 'ready';
  perform isolation_test.record('versions', 'save_studio_to_content', 'a_owner', 'one post for each platform', res.state is null and v_n = 3, coalesce(res.msg, '') || ' items=' || v_n);
  select count(*) into v_n from public.content_items where (id = v_li and platform = 'linkedin' and title = 'A lesson' and body = 'Longer' and cta = 'Call' and hashtags = '{#a}' and version_of = v_item and public.post_caption(content_items) = E'A lesson\n\nLonger\n\nCall\n\n#a')
    or (id = v_x and platform = 'x' and title = 'Short' and version_of = v_item) or (id = v_item and platform = 'instagram' and title = 'Main' and version_of is null);
  perform isolation_test.record('versions', 'content_items', 'postgres', 'each with its own words', v_n = 3, 'right=' || v_n);
  select count(*) into v_n from public.content_item_media where org_id = v_a and ((content_item_id = v_li and path = f || 'v-sq.jpg' and height = 1024) or (content_item_id = v_x and path = f || 'v.jpg') or (content_item_id = v_item and path = f || 'v.jpg'));
  perform isolation_test.record('versions', 'content_item_media', 'postgres', 'each with the picture in its shape', v_n = 3, 'right=' || v_n);
  select count(*) into v_n from public.content_items where studio_job_id = v_row and plan_post_id = v_post;
  perform isolation_test.record('versions', 'content_items', 'postgres', 'only the main post is the planned post', v_n = 1, 'linked=' || v_n);
  select count(*) into v_n from isolation_test.try('b_owner', format('select 1 from public.content_items where id in (%L, %L)', v_li, v_x)) t where t.rows_affected > 0;
  perform isolation_test.record('versions', 'content_items', 'b_owner', 'another workspace sees none of them', v_n = 0 and isolation_test.count_as('b_owner', format('select count(*) from public.content_items where version_of = %L', v_item)) = 0);

  -- saving again: the same posts, an unchanged one keeps its approval, a published one is left alone
  update public.content_items set status = 'approved' where false;
  set local session_replication_role = replica;
  update public.content_items set status = 'published' where id = v_x; update public.content_items set status = 'in_review' where id = v_li;
  set local session_replication_role = origin;
  perform isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_row));
  select versions into v_s2 from public.studio_jobs where id = v_row;
  select count(*) into v_n from public.content_items where studio_job_id = v_row;
  perform isolation_test.record('versions', 'save_studio_to_content', 'a_owner', 'saving again makes no second copies', v_n = 3 and v_s2 = v_s, 'items=' || v_n);
  select count(*) into v_n from public.content_items where (id = v_li and status = 'in_review') or (id = v_x and status = 'published');
  perform isolation_test.record('versions', 'save_studio_to_content', 'a_owner', 'an unchanged version keeps its state, and so does a published one', v_n = 2, 'kept=' || v_n);
  update public.studio_jobs set versions = jsonb_set(jsonb_set(versions, '{0,body}', '"Changed"'), '{1,body}', '"Changed"') where id = v_row;
  perform isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_row));
  select count(*) into v_n from public.content_items where (id = v_li and status = 'ready' and body = 'Changed') or (id = v_x and status = 'published' and body = '');
  perform isolation_test.record('versions', 'save_studio_to_content', 'a_owner', 'a changed version needs a new review, a published one is not touched', v_n = 2, 'right=' || v_n);
  -- an id of another workspace's post inside a version is not followed
  update public.studio_jobs set versions = jsonb_build_array(jsonb_build_object('platform', 'facebook', 'body', 'Mine', 'content_item_id', (select id from public.content_items where org_id = v_b limit 1))) where id = v_row;
  perform isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_row));
  select count(*) into v_n from public.content_items where body = 'Mine' and org_id <> v_a;
  perform isolation_test.record('versions', 'save_versions', 'postgres', 'another workspace''s post is never written to', v_n = 0 and exists (select 1 from public.content_items where body = 'Mine' and org_id = v_a), 'foreign=' || v_n);

  -- carousels and the videos made from them
  select row_id into v_car from public.start_carousel_job('carousel.outline', v_a, v_brand, v_user, '{"topic":"Steps","platform":"instagram","slide_count":4,"also":[{"platform":"linkedin"}]}');
  update public.carousel_jobs set status = 'done', copy = '{"body":"Swipe"}', outline = '[{"type":"cover","headline":"Steps"},{"type":"step"},{"type":"cta"}]', versions = '[{"platform":"linkedin","body":"A longer story","hashtags":["#b"]}]',
    outputs = jsonb_build_object('slides', jsonb_build_array(jsonb_build_object('idx', 0, 'png_path', f || 's0.png', 'thumb_path', f || 's0-t.jpg'), jsonb_build_object('idx', 1, 'png_path', f || 's1.png', 'thumb_path', f || 's1-t.jpg'))) where id = v_car;
  select * into res from isolation_test.try('a_owner', format('select public.save_carousel_to_content(%L)', v_car));
  select count(*) into v_n from public.content_items c where c.carousel_job_id = v_car and c.platform = 'linkedin' and c.body = 'A longer story' and c.title = 'Steps' and (select count(*) from public.content_item_media m where m.content_item_id = c.id) = 2;
  perform isolation_test.record('versions', 'save_carousel_to_content', 'a_owner', 'a carousel for two platforms, every slide in both', res.state is null and v_n = 1, coalesce(res.msg, '') || ' right=' || v_n);
  select row_id into v_vid from public.start_video_job('video.motion', v_a, v_brand, v_user, jsonb_build_object('carousel_job_id', v_car));
  select versions into v_s from public.video_jobs where id = v_vid;
  perform isolation_test.record('versions', 'video_jobs', 'postgres', 'a video from a carousel goes to the same platforms, as new posts', v_s->0->>'body' = 'A longer story' and not (v_s->0 ? 'content_item_id'), v_s::text);
  update public.video_jobs set status = 'done', copy = '{"title":"Steps","body":"Watch"}', outputs = jsonb_build_object('video_path', f || 'v.mp4', 'width', 1080, 'height', 1350) where id = v_vid;
  select * into res from isolation_test.try('a_owner', format('select public.save_video_to_content(%L)', v_vid));
  select count(*) into v_n from public.content_items c join public.content_item_media m on m.content_item_id = c.id where c.video_job_id = v_vid and m.kind = 'video' and m.path = f || 'v.mp4';
  perform isolation_test.record('versions', 'save_video_to_content', 'a_owner', 'a video for two platforms', res.state is null and v_n = 2, coalesce(res.msg, '') || ' right=' || v_n);

  -- a saved look may only show a picture of its own workspace
  select * into res from isolation_test.try('a_admin', format('insert into public.style_presets (org_id, style_key, label, direction, example_path) values (%L, %L, %L, %L, %L)', v_a, 'with-picture', 'L', 'Soft light.', f || 'v-t.jpg'));
  perform isolation_test.record('versions', 'style_presets', 'a_admin', 'a look with a picture of this workspace', res.state is null and res.rows_affected = 1, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_admin', format('insert into public.style_presets (org_id, style_key, label, direction, example_path) values (%L, %L, %L, %L, %L)', v_a, 'stolen-picture', 'L', 'Soft light.', 'org/' || v_b || '/brand/x/p.jpg'));
  perform isolation_test.record('versions', 'style_presets', 'a_admin', 'a picture of another workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- nobody writes these from a browser
  select * into res from isolation_test.try('a_owner', format('update public.studio_jobs set versions = %L where id = %L', '[]', v_row));
  perform isolation_test.record('versions', 'studio_jobs', 'a_owner', 'not written from a browser', res.state is not null or res.rows_affected = 0, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select private.save_versions(%L, %L, %L)', v_item, '[]', '{}'));
  perform isolation_test.record('versions', 'save_versions', 'a_owner', 'browsers cannot call it', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
end;
$$;

-- C13. Weekly content batch (P07a step 5) -------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_brand_b uuid := isolation_test.id('brand_b');
  v_user uuid := isolation_test.id('a_owner');
  v_done uuid := isolation_test.id('studio_a');
  res record; v_strat uuid; v_strat_draft uuid; v_strat_b uuid; v_batch uuid; v_n int; v_n2 int; v_before int; v_row uuid; v_item uuid; v_type text; v_title text;
  v_cal jsonb := jsonb_build_array(
    jsonb_build_object('scheduled_date', '2026-12-02', 'platform', 'linkedin', 'content_type', 'post', 'title', 'Org A planned post', 'hook', 'Start here'),
    jsonb_build_object('scheduled_date', '2026-12-03', 'platform', 'instagram', 'content_type', 'carousel', 'title', 'Org A carousel'));
  v_items jsonb := jsonb_build_array(
    jsonb_build_object('calendar_index', 0, 'platform', 'linkedin', 'post_type', 'single', 'aspect_ratio', '1:1'),
    jsonb_build_object('calendar_index', 1, 'platform', 'instagram', 'post_type', 'carousel', 'aspect_ratio', '4:5'));
begin
  update public.strategies set status = 'completed', approved_at = null where brand_id in (v_brand_a, v_brand_b) and status = 'approved';
  insert into public.strategies (org_id, brand_id, status, scope, content_calendar) values (v_a, v_brand_a, 'approved', 'week', v_cal) returning id into v_strat;
  insert into public.strategies (org_id, brand_id, status, scope, content_calendar) values (v_a, v_brand_a, 'completed', 'week', v_cal) returning id into v_strat_draft;
  insert into public.strategies (org_id, brand_id, status, scope, content_calendar) values (v_b, v_brand_b, 'approved', 'week', v_cal) returning id into v_strat_b;

  -- A batch creates the batch, one studio row and one brief job per item, together
  select count(*) into v_before from public.jobs where org_id = v_a and kind = 'studio.brief';
  select bt.batch_id into v_batch from public.start_content_batch(v_a, v_brand_a, v_user, v_strat, 'images', 'editorial-photo', 'gpt-image-1-mini', v_items, '[]'::jsonb, 12) bt limit 1;
  select count(*) into v_n from public.studio_jobs where batch_id = v_batch and org_id = v_a and auto_mode = 'images' and status = 'drafting' and source_kind = 'strategy';
  select count(*) - v_before into v_n2 from public.jobs where org_id = v_a and kind = 'studio.brief';
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'one studio row and one brief job per item', v_n = 2 and v_n2 = 2, 'rows=' || v_n || ' new jobs=' || v_n2);
  select topic, post_type into v_title, v_type from public.studio_jobs where batch_id = v_batch and (source_ref->>'calendar_index')::int = 1;
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'topic comes from the approved calendar; carousel kept', v_title = 'Org A carousel' and v_type = 'carousel', coalesce(v_title, '-') || ' / ' || coalesce(v_type, '-'));

  -- Captions-only batches never draw, so a carousel item becomes a single caption
  select bt.batch_id into v_batch from public.start_content_batch(v_a, v_brand_a, v_user, v_strat, 'caption', 'editorial-photo', 'gpt-image-1-mini', v_items) bt limit 1;
  select count(*) into v_n from public.studio_jobs where batch_id = v_batch and post_type = 'single' and slide_count is null and auto_mode = 'caption';
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'captions-only batch makes single caption items', v_n = 2, 'rows=' || v_n);

  -- Refusals create nothing
  select count(*) into v_before from public.content_batches where org_id = v_a;
  select * into res from isolation_test.try('a_owner', format('select * from public.start_content_batch(%L, %L, %L, %L, %L, %L, %L, %L::jsonb)', v_a, v_brand_a, v_user, v_strat, 'images', 'editorial-photo', 'gpt-image-1-mini', v_items::text));
  perform isolation_test.record('batch', 'start_content_batch', 'a_owner', 'browsers cannot call it directly', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_batch(%L, %L, %L, %L, %L, %L, %L, %L::jsonb)', v_a, v_brand_a, v_user, v_strat_draft, 'images', 'editorial-photo', 'gpt-image-1-mini', v_items::text));
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'a strategy that is not approved is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_batch(%L, %L, %L, %L, %L, %L, %L, %L::jsonb)', v_a, v_brand_a, v_user, v_strat_b, 'images', 'editorial-photo', 'gpt-image-1-mini', v_items::text));
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'another workspace''s strategy is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_batch(%L, %L, %L, %L, %L, %L, %L, %L::jsonb)', v_a, v_brand_a, v_user, v_strat, 'images', 'editorial-photo', 'gpt-image-1-mini',
    jsonb_build_array(jsonb_build_object('calendar_index', 5, 'platform', 'linkedin', 'post_type', 'single', 'aspect_ratio', '1:1'))::text));
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'an item outside the calendar is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_content_batch(%L, %L, %L, %L, %L, %L, %L, %L::jsonb)', v_a, v_brand_a, v_user, v_strat, 'images', 'editorial-photo', 'gpt-image-1-mini',
    (select jsonb_agg(jsonb_build_object('calendar_index', 0, 'platform', 'linkedin', 'post_type', 'single', 'aspect_ratio', '1:1')) from generate_series(1, 15))::text));
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'more than 14 posts is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.content_batches where org_id = v_a;
  perform isolation_test.record('batch', 'start_content_batch', 'postgres', 'refusals leave no batch behind', v_n = v_before, 'before=' || v_before || ' after=' || v_n);

  -- Auto-save: server only, batch items only, and only when ready
  select id into v_row from public.studio_jobs where batch_id = v_batch limit 1;
  select * into res from isolation_test.try('a_owner', format('select public.auto_save_studio(%L)', v_row));
  perform isolation_test.record('batch', 'auto_save_studio', 'a_owner', 'browsers cannot call it', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.auto_save_studio(%L)', v_row));
  perform isolation_test.record('batch', 'auto_save_studio', 'postgres', 'a caption still being written is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.studio_jobs set status = 'draft_ready', copy = '{"hook":"Org A caption","body":"Body","hashtags":["#a"]}'::jsonb where id = v_row;
  select public.auto_save_studio(v_row) into v_item;
  select type into v_type from public.content_items where id = v_item and org_id = v_a and status = 'ready';
  select count(*) into v_n from public.content_item_media where content_item_id = v_item;
  perform isolation_test.record('batch', 'auto_save_studio', 'postgres', 'a ready caption becomes a caption content item', v_type = 'caption' and v_n = 0, coalesce(v_type, '-') || ' media=' || v_n);
  select * into res from isolation_test.try('postgres', format('select public.auto_save_studio(%L)', v_done));
  perform isolation_test.record('batch', 'auto_save_studio', 'postgres', 'a studio job that is not a batch item is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
end;
$$;

-- C14. Carousel Studio (P07b) -----------------------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_brand_b uuid := isolation_test.id('brand_b');
  v_user uuid := isolation_test.id('a_owner');
  v_ca uuid := isolation_test.id('carousel_a');
  v_cb uuid := isolation_test.id('carousel_b');
  res record; v_job uuid; v_row uuid; v_job2 uuid; v_n int; v_n2 int; v_before int; v_status text; v_item uuid; v_exports text[]; v_x uuid; v_y uuid;
  v_outline jsonb := '[{"type":"cover","headline":"A"},{"type":"step","heading":"B","items":[{"heading":"b"}]},{"type":"cta","headline":"C","action":"Go"}]';
  v_brief jsonb := jsonb_build_object('topic', 'Spring launch', 'platform', 'instagram', 'aspect_ratio', '4:5', 'slide_count', 5);
begin
  -- An outline job creates the job and the carousel row together
  select job_id, row_id into v_job, v_row from public.start_carousel_job('carousel.outline', v_a, v_brand_a, v_user, v_brief);
  select count(*) into v_n from public.jobs where id = v_job and kind = 'carousel.outline' and status = 'queued';
  select count(*) into v_n2 from public.carousel_jobs where id = v_row and job_id = v_job and status = 'drafting' and slide_count = 5 and org_id = v_a;
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'outline creates job and carousel row together', v_n = 1 and v_n2 = 1, 'job=' || v_n || ' row=' || v_n2);

  select count(*) into v_before from public.jobs where org_id = v_a;
  select * into res from isolation_test.try('a_owner', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.outline', v_a, v_brand_a, v_user, v_brief::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'a_owner', 'browsers cannot call it directly', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.outline', v_a, v_brand_b, v_user, v_brief::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'brand from another workspace refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.outline', v_a, v_brand_a, v_user, (v_brief || '{"slide_count": 14}'::jsonb)::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'more than 10 slides refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.jobs where org_id = v_a;
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'refusals leave no orphan job', v_n = v_before, 'before=' || v_before || ' after=' || v_n);

  -- Rendering: not while drafting; claims the row; one at a time; at most 2 per workspace
  select * into res from isolation_test.try('postgres', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.render', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_row)::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'render refused while the outline is being written', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.carousel_jobs set status = 'draft_ready', outline = v_outline where id = v_row;
  select job_id into v_job2 from public.start_carousel_job('carousel.render', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_row, 'exports', jsonb_build_array('pdf')));
  select status, exports into v_status, v_exports from public.carousel_jobs where id = v_row and job_id = v_job2;
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'render claims the row and always includes PNG', v_status = 'rendering' and v_exports @> array['png', 'pdf'], coalesce(v_status, '-') || ' ' || coalesce(v_exports::text, '-'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.render', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_row)::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'a second render of the same carousel is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.render', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_cb)::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'another workspace''s carousel refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.render', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_ca, 'exports', jsonb_build_array('gif'))::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'unknown export refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  -- second render in the workspace is fine, a third is refused
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, outline) values (v_a, v_brand_a, 'draft_ready', 't', 'instagram', v_outline) returning id into v_x;
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, outline) values (v_a, v_brand_a, 'draft_ready', 't', 'instagram', v_outline) returning id into v_y;
  perform public.start_carousel_job('carousel.render', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_x));
  select * into res from isolation_test.try('postgres', format('select * from public.start_carousel_job(%L, %L, %L, %L, %L::jsonb)', 'carousel.render', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_y)::text));
  perform isolation_test.record('carousel', 'start_carousel_job', 'postgres', 'a third render at once in one workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Rescue fails a dead render
  update public.jobs set status = 'running', started_at = now() - interval '30 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_job2;
  perform public.rescue_stuck_jobs(10);
  select status into v_status from public.carousel_jobs where id = v_row;
  perform isolation_test.record('carousel', 'rescue_stuck_jobs', 'postgres', 'a dead render fails the carousel row', v_status = 'failed', coalesce(v_status, '-'));

  -- Save to content
  update public.carousel_jobs set status = 'done', copy = '{"body":"Post text","hashtags":["#a"]}',
    outputs = jsonb_build_object('slides', jsonb_build_array(
      jsonb_build_object('idx', 0, 'png_path', 'org/' || v_a || '/c/0.png', 'thumb_path', 'org/' || v_a || '/c/0t.jpg'),
      jsonb_build_object('idx', 1, 'png_path', 'org/' || v_a || '/c/1.png', 'thumb_path', 'org/' || v_a || '/c/1t.jpg')),
      'pdf_path', 'org/' || v_a || '/c/all.pdf')
  where id = v_ca;
  select * into res from isolation_test.try('a_viewer', format('select public.save_carousel_to_content(%L)', v_ca));
  perform isolation_test.record('carousel', 'save_carousel_to_content', 'a_viewer', 'viewer cannot save', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.save_carousel_to_content(%L)', v_ca));
  perform isolation_test.record('carousel', 'save_carousel_to_content', 'b_owner', 'another workspace cannot save', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.save_carousel_to_content(%L)', v_row));
  perform isolation_test.record('carousel', 'save_carousel_to_content', 'a_owner', 'an unrendered carousel cannot be saved', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.save_carousel_to_content(%L)', v_ca));
  perform isolation_test.record('carousel', 'save_carousel_to_content', 'a_owner', 'owner saves a rendered carousel', res.state is null, coalesce(res.msg, ''));
  select content_item_id into v_item from public.carousel_jobs where id = v_ca;
  select count(*) into v_n from public.content_items where id = v_item and type = 'carousel' and status = 'ready' and carousel_job_id = v_ca and metadata->>'pdf_path' like 'org/' || v_a || '/%';
  select count(*) into v_n2 from public.content_item_media where content_item_id = v_item;
  perform isolation_test.record('carousel', 'save_carousel_to_content', 'a_owner', 'a ready carousel item with every slide and the PDF', v_n = 1 and v_n2 = 2, 'item=' || v_n || ' media=' || v_n2);
  update public.carousel_jobs set outputs = jsonb_set(outputs, '{pdf_path}', to_jsonb('org/' || v_b || '/c/stolen.pdf')) where id = v_ca;
  select * into res from isolation_test.try('a_owner', format('select public.save_carousel_to_content(%L)', v_ca));
  perform isolation_test.record('carousel', 'save_carousel_to_content', 'a_owner', 'a file outside the workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('a_owner', format('update public.carousel_jobs set status = %L where id = %L', 'done', v_row));
  perform isolation_test.record('carousel', 'carousel_jobs', 'a_owner', 'owner cannot change a carousel directly', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
end;
$$;

-- C15. Video Studio (P07c) --------------------------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_brand_b uuid := isolation_test.id('brand_b');
  v_user uuid := isolation_test.id('a_owner');
  v_car_b uuid; v_car_ok uuid; v_car_empty uuid;
  res record; v_job uuid; v_row uuid; v_job2 uuid; v_n int; v_n2 int; v_before int; v_status text; v_item uuid; v_item2 uuid; v_m uuid; v_s uuid; v_x uuid; v_y uuid; v_c uuid; v_done uuid;
  v_mode text; v_ratio text; v_cost numeric; v_in jsonb;
  v_shots jsonb := '[{"idx":0,"seconds":4,"scene":"s","status":"pending"},{"idx":1,"seconds":4,"scene":"s","status":"pending"}]';
  v_story jsonb := jsonb_build_object('topic', 'Spring launch', 'platform', 'instagram', 'video_type', 'problem-fix', 'aspect_ratio', '9:16', 'engine', 'gemini-omni-1.2-flash', 'resolution', '720p', 'estimate_usd', 0.6);
  v_outline jsonb := '[{"type":"cover","headline":"A"},{"type":"step","heading":"B","items":[{"heading":"b"}]},{"type":"cta","headline":"C","action":"Go"}]';
begin
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, aspect_ratio, outline) values (v_b, v_brand_b, 'draft_ready', 'B car', 'instagram', '4:5', v_outline) returning id into v_car_b;
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, aspect_ratio, outline) values (v_a, v_brand_a, 'draft_ready', 'A car', 'instagram', '1:1', v_outline) returning id into v_car_ok;
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, outline) values (v_a, v_brand_a, 'drafting', 'A empty', 'instagram', '[]') returning id into v_car_empty;
  update public.video_jobs set status = 'failed' where org_id = v_a and status = 'generating';

  -- Storyboard: job + video row together; browsers cannot call; refusals leave nothing behind
  select count(*) into v_before from public.jobs where org_id = v_a;
  select job_id, row_id into v_job, v_row from public.start_video_job('video.storyboard', v_a, v_brand_a, v_user, v_story);
  select count(*) into v_n from public.jobs where id = v_job and kind = 'video.storyboard' and status = 'queued';
  select count(*) into v_n2 from public.video_jobs where id = v_row and job_id = v_job and status = 'drafting' and mode = 'clips' and estimated_usd = 0.6;
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'storyboard creates job and video row together', v_n = 1 and v_n2 = 1, 'job=' || v_n || ' row=' || v_n2);
  select * into res from isolation_test.try('a_owner', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.storyboard', v_a, v_brand_a, v_user, v_story::text));
  perform isolation_test.record('video', 'start_video_job', 'a_owner', 'browsers cannot call it directly', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.storyboard', v_a, v_brand_b, v_user, v_story::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'brand from another workspace refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.storyboard', v_a, v_brand_a, v_user, (v_story || '{"estimate_usd": 5.5}'::jsonb)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'THE CEILING: a video estimated over USD 5 is refused at the start', res.state is not null and res.msg like '%USD 5%', coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.jobs where org_id = v_a;
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'refusals leave no orphan job', v_n = v_before + 1, 'before=' || v_before || ' after=' || v_n);

  -- Motion: from a carousel of this brand; free; straight to generating
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.motion', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_car_b)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'another workspace''s carousel refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.motion', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_car_empty)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'a carousel with no slides refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select job_id, row_id into v_job2, v_m from public.start_video_job('video.motion', v_a, v_brand_a, v_user, jsonb_build_object('carousel_job_id', v_car_ok, 'voiceover', true, 'voice_id', 'Charon'));
  select status, mode, aspect_ratio into v_status, v_mode, v_ratio from public.video_jobs where id = v_m and carousel_job_id = v_car_ok and voiceover;
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'motion video starts generating, from the carousel, in its shape', v_status = 'generating' and v_mode = 'motion' and v_ratio = '1:1', coalesce(v_status, '-') || ' ' || coalesce(v_mode, '-') || ' ' || coalesce(v_ratio, '-'));

  -- Generate: not while drafting; claims the row; a second one refused; at most 2 videos at once
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_row, 'estimate_usd', 0.4)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'generate refused while the storyboard is being written', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.video_jobs set status = 'draft_ready', shots = v_shots where id = v_row;
  select job_id into v_s from public.start_video_job('video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_row, 'estimate_usd', 0.4));
  select status into v_status from public.video_jobs where id = v_row and job_id = v_s and estimated_usd = 0.4;
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'generate claims the row and records the run''s price', v_status = 'generating', coalesce(v_status, 'no row'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_row, 'estimate_usd', 0.4)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'a second generation of the same video is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots) values (v_a, v_brand_a, 'draft_ready', 'clips', 'problem-fix', 'third', 'instagram', 'gemini-omni-1.2-flash', '720p', v_shots) returning id into v_c;
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_c, 'estimate_usd', 0.4)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'a third video at once in one workspace is refused', res.state is not null and res.msg like '%Two videos%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', isolation_test.id('video_b'), 'estimate_usd', 0.4)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'another workspace''s video refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Rescue: a dead run fails the video row (the motion video keeps going) and frees a place
  update public.jobs set status = 'running', started_at = now() - interval '30 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_s;
  perform public.rescue_stuck_jobs(10);
  select status into v_status from public.video_jobs where id = v_row;
  perform isolation_test.record('video', 'rescue_stuck_jobs', 'postgres', 'a dead run fails the video row', v_status = 'failed', coalesce(v_status, '-'));
  select status into v_status from public.video_jobs where id = v_m;
  perform isolation_test.record('video', 'rescue_stuck_jobs', 'postgres', 'a video still waiting is left alone', v_status = 'generating', coalesce(v_status, '-'));

  -- THE CEILING on a running total: what the video already cost counts
  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots, cost_usd) values (v_a, v_brand_a, 'failed', 'clips', 'problem-fix', 'x', 'instagram', 'gemini-omni-1.2-flash', '720p', v_shots, 4.9) returning id into v_x;
  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots, cost_usd) values (v_a, v_brand_a, 'failed', 'clips', 'problem-fix', 'y', 'instagram', 'gemini-omni-1.2-flash', '720p', v_shots, 4.5) returning id into v_y;
  select count(*) into v_before from public.jobs where org_id = v_a;
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_x, 'estimate_usd', 0.2)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'THE CEILING: 4.90 already spent plus 0.20 is refused', res.state is not null and res.msg like '%USD 5 limit%', coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.jobs where org_id = v_a;
  select status into v_status from public.video_jobs where id = v_x;
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'a refused over-limit run creates no job and changes no row', v_n = v_before and v_status = 'failed', 'jobs ' || v_before || '->' || v_n || ' status=' || v_status);
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_y, 'estimate_usd', 0.51)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'THE CEILING: 4.50 + 0.51 is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_y, 'estimate_usd', 0.5)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'exactly at the limit (4.50 + 0.50) is allowed', res.state is null, coalesce(res.msg, ''));

  -- Save to content
  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots, copy, outputs)
    values (v_a, v_brand_a, 'done', 'clips', 'problem-fix', 'Org A finished video', 'instagram', 'gemini-omni-1.2-flash', '720p', v_shots, '{"title":"Better coffee","body":"Post text","hashtags":["#a"]}',
      jsonb_build_object('video_path', 'org/' || v_a || '/v/final.mp4', 'thumb_path', 'org/' || v_a || '/v/thumb.jpg', 'seconds', 12, 'width', 720, 'height', 1280)) returning id into v_done;
  select * into res from isolation_test.try('a_viewer', format('select public.save_video_to_content(%L)', v_done));
  perform isolation_test.record('video', 'save_video_to_content', 'a_viewer', 'viewer cannot save', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.save_video_to_content(%L)', v_done));
  perform isolation_test.record('video', 'save_video_to_content', 'b_owner', 'another workspace cannot save', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.save_video_to_content(%L)', v_x));
  perform isolation_test.record('video', 'save_video_to_content', 'a_owner', 'an unfinished video cannot be saved', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.save_video_to_content(%L)', v_done));
  perform isolation_test.record('video', 'save_video_to_content', 'a_owner', 'owner saves a finished video', res.state is null, coalesce(res.msg, ''));
  select content_item_id into v_item from public.video_jobs where id = v_done;
  select count(*) into v_n from public.content_items where id = v_item and type = 'video' and status = 'ready' and video_job_id = v_done and org_id = v_a;
  select count(*) into v_n2 from public.content_item_media where content_item_id = v_item and kind = 'video' and path like 'org/' || v_a || '/%' and width = 720;
  perform isolation_test.record('video', 'save_video_to_content', 'a_owner', 'a ready video item with its file', v_n = 1 and v_n2 = 1, 'item=' || v_n || ' media=' || v_n2);
  perform isolation_test.try('a_owner', format('select public.save_video_to_content(%L)', v_done));
  select content_item_id into v_item2 from public.video_jobs where id = v_done;
  select count(*) into v_n from public.content_items where video_job_id = v_done;
  select count(*) into v_n2 from public.content_item_media where content_item_id = v_item;
  perform isolation_test.record('video', 'save_video_to_content', 'a_owner', 'saving again updates the same item', v_item = v_item2 and v_n = 1 and v_n2 = 1, 'items=' || v_n || ' media=' || v_n2);
  update public.video_jobs set outputs = jsonb_set(outputs, '{video_path}', to_jsonb('org/' || v_b || '/v/stolen.mp4')) where id = v_done;
  select * into res from isolation_test.try('a_owner', format('select public.save_video_to_content(%L)', v_done));
  perform isolation_test.record('video', 'save_video_to_content', 'a_owner', 'a file outside the workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('a_owner', format('update public.video_jobs set status = %L where id = %L', 'done', v_x));
  perform isolation_test.record('video', 'video_jobs', 'a_owner', 'owner cannot change a video directly', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_owner', format('update public.video_jobs set cost_usd = 0 where id = %L', v_x));
  perform isolation_test.record('video', 'video_jobs', 'a_owner', 'owner cannot reset what a video has cost', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));

  -- Redo one part of a finished video: only that part is opened up, and the old take comes back if the new one fails
  update public.video_jobs set status = 'failed' where org_id = v_a and status = 'generating';
  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots, voiceover, voice_script, audio, cost_usd)
    values (v_a, v_brand_a, 'done', 'clips', 'problem-fix', 'redo me', 'instagram', 'gemini-omni-1.2-flash', '720p',
      '[{"idx":0,"seconds":4,"scene":"s","status":"done","clip_path":"c0"},{"idx":1,"seconds":4,"scene":"s","status":"done","clip_path":"c1"}]', true, 'Hello', '{"voice_path":"v1"}', 0.4)
    returning id into v_x;
  v_in := jsonb_build_object('video_job_id', v_x, 'estimate_usd', 0.2);

  select * into res from isolation_test.try('a_owner', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, (v_in || '{"redo_shot": 1}'::jsonb)::text));
  perform isolation_test.record('video', 'start_video_job', 'a_owner', 'browsers cannot redo a shot directly', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, (v_in || '{"redo_shot": 5}'::jsonb)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'redoing a shot that is not there is refused', res.state is not null and res.msg like '%shot%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, (v_in || '{"redo_audio": "music"}'::jsonb)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'redoing music a video does not have is refused', res.state is not null and res.msg like '%music%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, (v_in || '{"redo_audio": "picture"}'::jsonb)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'an unknown part cannot be redone', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, jsonb_build_object('video_job_id', v_x, 'estimate_usd', 4.7, 'redo_shot', 1)::text));
  select count(*) into v_n from public.video_jobs where id = v_x and status = 'done' and shots->1->>'clip_path' = 'c1';
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'THE CEILING: a redo over the limit is refused and changes nothing', res.state is not null and res.msg like '%USD 5 limit%' and v_n = 1, coalesce(res.msg, 'ACCEPTED'));

  select job_id into v_s from public.start_video_job('video.generate', v_a, v_brand_a, v_user, v_in || '{"redo_shot": 1}'::jsonb);
  select count(*) into v_n from public.video_jobs where id = v_x and status = 'generating' and job_id = v_s
    and shots->0->>'status' = 'done' and shots->0->>'clip_path' = 'c0'
    and shots->1->>'status' = 'pending' and shots->1->>'clip_path' is null and shots->1->>'previous_clip_path' = 'c1'
    and audio->>'voice_path' = 'v1';
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'redo opens up only the chosen shot and keeps the old take aside', v_n = 1, 'n=' || v_n);
  update public.video_jobs set status = 'failed', error_message = 'The service refused it.' where id = v_x;
  select count(*) into v_n from public.video_jobs where id = v_x and shots->1->>'status' = 'done' and shots->1->>'clip_path' = 'c1'
    and shots->1->>'previous_clip_path' is null and error_message like 'The new take could not be made%The service refused it.';
  perform isolation_test.record('video', 'video_jobs', 'postgres', 'a failed redo brings the old shot back and says so', v_n = 1, 'n=' || v_n);

  select job_id into v_s from public.start_video_job('video.generate', v_a, v_brand_a, v_user, v_in || '{"redo_audio": "voice"}'::jsonb);
  select count(*) into v_n from public.video_jobs where id = v_x and audio->>'voice_path' is null and audio->>'previous_voice_path' = 'v1' and shots->1->>'status' = 'done';
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'redoing the voice leaves every shot alone', v_n = 1, 'n=' || v_n);
  update public.jobs set status = 'running', started_at = now() - interval '30 minutes', heartbeat_at = now() - interval '30 minutes' where id = v_s;
  perform public.rescue_stuck_jobs(10);
  select count(*) into v_n from public.video_jobs where id = v_x and status = 'failed' and audio->>'voice_path' = 'v1' and audio->>'previous_voice_path' is null;
  perform isolation_test.record('video', 'video_jobs', 'postgres', 'a dead redo brings the old voiceover back', v_n = 1, 'n=' || v_n);

  update public.video_jobs set shots = jsonb_set(shots, '{0,status}', '"pending"') where id = v_x;
  select * into res from isolation_test.try('postgres', format('select * from public.start_video_job(%L, %L, %L, %L, %L::jsonb)', 'video.generate', v_a, v_brand_a, v_user, (v_in || '{"redo_shot": 1}'::jsonb)::text));
  perform isolation_test.record('video', 'start_video_job', 'postgres', 'a half-made video cannot redo one part', res.state is not null and res.msg like '%whole video%', coalesce(res.msg, 'ACCEPTED'));

end;
$$;

-- C16. Review, maker-checker, comments and notification preferences (P08) ----------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_owner uuid := isolation_test.id('a_owner');
  v_admin uuid := isolation_test.id('a_admin');
  v_viewer uuid := isolation_test.id('a_viewer');
  v_editor uuid := isolation_test.id('c_user');
  v_reviewer uuid := isolation_test.id('d_user');
  v_outsider uuid := isolation_test.id('b_owner');
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; i5 uuid; i6 uuid; v_bi uuid; v_k uuid; v_k2 uuid; v_cm uuid; v_cm2 uuid;
  v_ids uuid[] := '{}'; v_big uuid[] := '{}'; v_x uuid;
  res record; v_n int; v_n2 int; v_status text; v_sub uuid; v_state text; v_before int; v_rev int; v_x2 int;
begin
  -- members for this section: an editor (c_user) and a reviewer (d_user, who accepted an invite earlier)
  delete from public.memberships where org_id = v_a and user_id = v_editor;
  insert into public.memberships (org_id, user_id, role) values (v_a, v_editor, 'editor');
  update public.memberships set role = 'reviewer' where org_id = v_a and user_id = v_reviewer;
  -- d_user joins again as a reviewer, the real way (an invitation), and gets Full on Creative Review
  delete from public.memberships where org_id = v_a and user_id = v_reviewer;
  delete from public.invitations where org_id = v_a and lower(email) = 'd_user@isolation.test' and accepted_at is null;
  insert into public.invitations (org_id, email, role, token_hash, invited_by)
    values (v_a, 'd_user@isolation.test', 'reviewer', encode(extensions.digest('iso-reviewer-token'::bytea, 'sha256'), 'hex'), v_owner);
  select * into res from isolation_test.try('d_user', 'select public.accept_invitation(''iso-reviewer-token'')');
  select count(*) into v_n from public.feature_access where org_id = v_a and user_id = v_reviewer and feature = 'review' and level = 'full';
  select count(*) into v_n2 from public.feature_access where org_id = v_a and user_id = v_reviewer and feature = 'brand' and level = 'view';
  perform isolation_test.record('review', 'accept_invitation', 'd_user', 'an invited reviewer gets Full on review and View elsewhere', res.state is null and v_n = 1 and v_n2 = 1, coalesce(res.msg, 'review=' || v_n || ' brand=' || v_n2));

  -- plan flag lives in data
  perform isolation_test.record('review', 'plan_limits', 'postgres', 'maker_checker is on for trial and pro, off for starter',
    (select value from public.plan_limits where plan_id = 'trial' and key = 'maker_checker') = 1
    and (select value from public.plan_limits where plan_id = 'pro' and key = 'maker_checker') = 1
    and (select value from public.plan_limits where plan_id = 'starter' and key = 'maker_checker') = 0);

  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'R1', 'body one', v_editor) returning id into i1;
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'R2', 'body two', v_editor) returning id into i2;
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'R3', 'body three', v_admin) returning id into i3;
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'R4', 'body four', v_admin) returning id into i4;
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'R5', 'body five', v_editor) returning id into i5;
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'R6', 'body six', v_editor) returning id into i6;
  select id into v_bi from public.content_items where org_id = v_b limit 1;

  -- Submitting ---------------------------------------------------------------------------------------
  select * into res from isolation_test.try('a_viewer', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.record('review', 'submit_for_review', 'a_viewer', 'a viewer cannot submit', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.record('review', 'submit_for_review', 'b_owner', 'another workspace cannot submit our item', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('anon', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.record('review', 'submit_for_review', 'anon', 'signed-out callers refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L, %L)', i1, v_viewer));
  perform isolation_test.record('review', 'submit_for_review', 'c_user', 'the chosen reviewer must be allowed to approve', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L, null, ''please check the tone'')', i1));
  select status, submitted_by into v_status, v_sub from public.content_items where id = i1;
  perform isolation_test.record('review', 'submit_for_review', 'c_user', 'positive control: an editor can submit', res.state is null and v_status = 'in_review' and v_sub = v_editor, coalesce(res.msg, 'status=' || v_status));
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.record('review', 'submit_for_review', 'c_user', 'an item already in review cannot be submitted again', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.review_requests where content_item_id = i1 and status = 'pending';
  perform isolation_test.record('review', 'review_requests', 'postgres', 'exactly one pending request per item', v_n = 1, 'pending=' || v_n);

  -- everyone who may approve (and nobody else) is told
  select count(*) into v_n from public.notifications where org_id = v_a and type = 'assigned_for_review' and link like '%' || i1::text and user_id in (v_owner, v_admin, v_reviewer);
  select count(*) into v_n2 from public.notifications where org_id = v_a and type = 'assigned_for_review' and link like '%' || i1::text and user_id in (v_editor, v_viewer);
  perform isolation_test.record('review', 'notifications', 'postgres', 'approvers are notified; the submitter and viewers are not', v_n = 3 and v_n2 = 0, 'approvers=' || v_n || ' others=' || v_n2);

  -- Reviewer picker ----------------------------------------------------------------------------------
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.reviewer_options(%L)', v_a));
  v_n2 := isolation_test.count_as('a_owner', format('select count(*) from public.reviewer_options(%L) where user_id in (%L, %L)', v_a, v_viewer, v_editor));
  perform isolation_test.record('review', 'reviewer_options', 'a_owner', 'lists people who can approve, not viewers or editors', v_n = 3 and v_n2 = 0, 'all=' || v_n || ' wrong=' || v_n2);
  v_n := isolation_test.count_as('b_owner', format('select count(*) from public.reviewer_options(%L)', v_a));
  perform isolation_test.record('review', 'reviewer_options', 'b_owner', 'another workspace gets no names', v_n <= 0, 'rows=' || v_n);

  -- What the screen needs to know about the caller: their own review level and whether maker-checker is on
  v_n := isolation_test.count_as('a_owner', format('select level from public.my_review_access(%L)', v_a));
  v_n2 := isolation_test.count_as('a_viewer', format('select level from public.my_review_access(%L)', v_a));
  perform isolation_test.record('review', 'my_review_access', 'a_owner', 'an owner has level 3, a viewer level 1', v_n = 3 and v_n2 = 1, 'owner=' || v_n || ' viewer=' || v_n2);
  v_n := isolation_test.count_as('b_owner', format('select level from public.my_review_access(%L)', v_a));
  perform isolation_test.record('review', 'my_review_access', 'b_owner', 'a stranger learns level 0 about our workspace', v_n = 0, 'level=' || v_n);
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.my_review_access(%L) where maker_checker', v_a));
  perform isolation_test.record('review', 'my_review_access', 'a_owner', 'maker-checker shows as on for the trial plan', v_n = 1, 'rows=' || v_n);

  -- Maker-checker (trial plan: on) -----------------------------------------------------------------
  select * into res from isolation_test.try('a_admin', format('select public.submit_for_review(%L, %L)', i3, v_admin));
  perform isolation_test.record('review', 'submit_for_review', 'a_admin', 'maker-checker: you cannot pick yourself as the reviewer', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('select public.submit_for_review(%L)', i3));
  perform isolation_test.record('review', 'submit_for_review', 'a_admin', 'positive control: an admin can submit', res.state is null, res.msg);

  select * into res from isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', i3));
  select status into v_status from public.content_items where id = i3;
  perform isolation_test.record('review', 'decide_review', 'a_admin', 'THE RULE: a maker cannot approve their own item (RPC)', res.state is not null and v_status = 'in_review', coalesce(res.msg, 'ACCEPTED') || ' status=' || v_status);
  select * into res from isolation_test.try('a_admin', format('update public.content_items set status = ''approved'' where id = %L', i3));
  select status into v_status from public.content_items where id = i3;
  perform isolation_test.record('review', 'content_items', 'a_admin', 'THE RULE: nor by writing the item directly', coalesce(res.rows_affected, 0) = 0 and v_status = 'in_review', 'status=' || v_status);
  select * into res from isolation_test.try('postgres', format('update public.content_items set status = ''approved'' where id = %L', i3));
  select status into v_status from public.content_items where id = i3;
  perform isolation_test.record('review', 'content_items', 'postgres', 'THE RULE: even server code cannot approve without an approved review', res.state is not null and v_status = 'in_review', coalesce(res.msg, 'ACCEPTED') || ' status=' || v_status);
  select * into res from isolation_test.try('postgres', format('update public.review_requests set status = ''approved'', decided_by = %L, decided_at = now() where content_item_id = %L and status = ''pending''', v_admin, i3));
  perform isolation_test.record('review', 'review_requests', 'postgres', 'THE RULE: even a forged review row is refused (submitter = decider)', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('update public.review_requests set status = ''approved'', decided_by = %L, decided_at = now() where content_item_id = %L and status = ''pending''', v_viewer, i3));
  perform isolation_test.record('review', 'review_requests', 'postgres', 'a decision by someone who may not approve is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('c_user', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('review', 'decide_review', 'c_user', 'an editor cannot approve', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('review', 'decide_review', 'a_viewer', 'a viewer cannot approve', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('review', 'decide_review', 'b_owner', 'another workspace cannot approve our item', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.decide_review(%L, ''maybe'')', i1));
  perform isolation_test.record('review', 'decide_review', 'a_owner', 'unknown decision refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('a_owner', format('select public.decide_review(%L, ''approve'', ''looks good'')', i3));
  select status into v_status from public.content_items where id = i3;
  select count(*) into v_n from public.review_requests where content_item_id = i3 and status = 'approved' and decided_by = v_owner and decision_note = 'looks good';
  perform isolation_test.record('review', 'decide_review', 'a_owner', 'positive control: a different person approves', res.state is null and v_status = 'approved' and v_n = 1, coalesce(res.msg, 'status=' || v_status));
  select count(*) into v_n from public.audit_log where org_id = v_a and action = 'review.approved' and target_id = i3::text and actor_id = v_owner;
  perform isolation_test.record('review', 'audit_log', 'postgres', 'the approval is audited', v_n = 1, 'rows=' || v_n);
  select count(*) into v_n from public.notifications where org_id = v_a and user_id = v_admin and type = 'approved' and link like '%' || i3::text;
  perform isolation_test.record('review', 'notifications', 'postgres', 'the maker is told about the approval', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('a_owner', format('select public.decide_review(%L, ''approve'')', i3));
  perform isolation_test.record('review', 'decide_review', 'a_owner', 'an item that is not in review cannot be decided again', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Send back (a reviewer, with a note) ---------------------------------------------------------------
  select * into res from isolation_test.try('d_user', format('select public.decide_review(%L, ''send_back'', ''shorter please'')', i1));
  select status, revision_count into v_status, v_rev from public.content_items where id = i1;
  select count(*) into v_n from public.review_requests where content_item_id = i1 and status = 'sent_back' and decision_note = 'shorter please' and decided_by = v_reviewer;
  perform isolation_test.record('review', 'decide_review', 'd_user', 'a reviewer can send an item back with a note', res.state is null and v_status = 'rejected' and v_n = 1, coalesce(res.msg, 'status=' || v_status));
  select count(*) into v_n from public.notifications where org_id = v_a and user_id = v_editor and type = 'sent_back' and body like '%shorter please%';
  perform isolation_test.record('review', 'notifications', 'postgres', 'the maker sees the note in their notification', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('review', 'submit_for_review', 'c_user', 'a sent-back item can be sent for review again', res.state is null and v_status = 'in_review', coalesce(res.msg, 'status=' || v_status));

  -- Cancel (withdraw) ------------------------------------------------------------------------------
  select * into res from isolation_test.try('a_viewer', format('select public.cancel_review(%L)', i1));
  perform isolation_test.record('review', 'cancel_review', 'a_viewer', 'a viewer cannot withdraw someone else''s request', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.cancel_review(%L)', i1));
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('review', 'cancel_review', 'c_user', 'the submitter can withdraw a request', res.state is null and v_status = 'ready', coalesce(res.msg, 'status=' || v_status));

  -- Starter plan: simple approval, no maker-checker ------------------------------------------------
  update public.organizations set plan_id = 'starter' where id = v_a;
  select * into res from isolation_test.try('a_admin', format('select public.submit_for_review(%L)', i4));
  select * into res from isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', i4));
  select status into v_status from public.content_items where id = i4;
  perform isolation_test.record('review', 'decide_review', 'a_admin', 'starter: simple approval, you may approve your own item', res.state is null and v_status = 'approved', coalesce(res.msg, 'status=' || v_status));
  update public.organizations set plan_id = 'trial' where id = v_a;

  -- Bulk: 20 items approved in one call, each audited -----------------------------------------------
  for v_n in 1..20 loop
    insert into public.content_items (org_id, brand_id, type, status, title, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'Bulk ' || v_n, v_editor) returning id into v_x;
    v_ids := v_ids || v_x;
    select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_x));
    if res.state is not null then raise exception 'seed failed (bulk submit): %', res.msg; end if;
  end loop;
  select * into res from isolation_test.try('c_user', format('select * from public.decide_reviews(%L::uuid[], ''approve'')', v_ids::text));
  perform isolation_test.record('review', 'decide_reviews', 'c_user', 'an editor cannot bulk approve', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select * from public.decide_reviews(%L::uuid[], ''approve'', ''batch ok'')', v_ids::text));
  select count(*) into v_n from public.content_items where id = any(v_ids) and status = 'approved';
  select count(*) into v_n2 from public.audit_log where org_id = v_a and action = 'review.approved' and target_id = any(select x::text from unnest(v_ids) x) and actor_id = v_owner;
  perform isolation_test.record('review', 'decide_reviews', 'a_owner', 'bulk approve of 20 items works and every one is audited', res.state is null and v_n = 20 and v_n2 = 20, coalesce(res.msg, 'approved=' || v_n || ' audited=' || v_n2));

  -- Bulk reports a failure per item, never hides it
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', i5));
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', i6));
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.decide_reviews(%L::uuid[], ''send_back'', ''redo'') where ok', array[i5, i6]::text));
  v_n2 := isolation_test.count_as('a_owner', format('select count(*) from public.decide_reviews(%L::uuid[], ''send_back'') where not ok and error is not null', array[i5, v_bi, i3]::text));
  perform isolation_test.record('review', 'decide_reviews', 'a_owner', 'bulk send back works; items that cannot be decided come back with a reason', v_n = 2 and v_n2 = 3, 'ok=' || v_n || ' failed=' || v_n2);
  for v_n in 1..51 loop v_big := v_big || gen_random_uuid(); end loop;
  select * into res from isolation_test.try('a_owner', format('select * from public.decide_reviews(%L::uuid[], ''approve'')', v_big::text));
  perform isolation_test.record('review', 'decide_reviews', 'a_owner', 'more than 50 items in one call refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Direct writes to review data are not possible from the browser -------------------------------------------
  select * into res from isolation_test.try('a_owner', format('insert into public.review_requests (org_id, content_item_id, status) values (%L, %L, ''approved'')', v_a, i2));
  perform isolation_test.record('review', 'review_requests', 'a_owner', 'no direct insert of a review request', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('update public.review_requests set status = ''approved'' where org_id = %L', v_a));
  perform isolation_test.record('review', 'review_requests', 'a_owner', 'no direct update of a review request', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_owner', format('insert into public.content_activity (org_id, content_item_id, kind, note) values (%L, %L, ''comment'', ''x'')', v_a, i2));
  perform isolation_test.record('review', 'content_activity', 'a_owner', 'activity cannot be forged', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('insert into public.content_comments (org_id, content_item_id, author_id, body) values (%L, %L, %L, ''x'')', v_a, i2, v_owner));
  perform isolation_test.record('review', 'content_comments', 'a_owner', 'no direct insert of a comment', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- Comments and @mentions -----------------------------------------------------------------------------------
  select * into res from isolation_test.try('b_owner', format('select public.add_comment(%L, ''hello'')', i2));
  perform isolation_test.record('review', 'add_comment', 'b_owner', 'another workspace cannot comment', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('select public.add_comment(%L, %L)', i2, repeat('x', 2001)));
  perform isolation_test.record('review', 'add_comment', 'a_viewer', 'an over-long comment is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('select public.add_comment(%L, ''   '')', i2));
  perform isolation_test.record('review', 'add_comment', 'a_viewer', 'an empty comment is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('select public.add_comment(%L, ''hi'', null, %L::uuid[])', i2, array[v_outsider]::text));
  perform isolation_test.record('review', 'add_comment', 'a_viewer', 'mentioning someone outside the workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('select public.add_comment(%L, ''@admin can you look?'', null, %L::uuid[])', i2, array[v_admin]::text));
  select count(*) into v_n from public.content_comments where content_item_id = i2 and author_id = v_viewer and mentions = array[v_admin];
  perform isolation_test.record('review', 'add_comment', 'a_viewer', 'positive control: any member can comment and mention a teammate', res.state is null and v_n = 1, coalesce(res.msg, 'rows=' || v_n));
  select count(*) into v_n from public.notifications where org_id = v_a and user_id = v_admin and type = 'mentioned' and link like '%' || i2::text;
  perform isolation_test.record('review', 'notifications', 'postgres', 'the person mentioned is notified', v_n = 1, 'rows=' || v_n);
  select id into v_cm from public.content_comments where content_item_id = i2 and author_id = v_viewer limit 1;
  select * into res from isolation_test.try('a_admin', format('select public.add_comment(%L, ''yes'', %L)', i2, v_cm));
  perform isolation_test.record('review', 'add_comment', 'a_admin', 'replying in a thread works', res.state is null and exists (select 1 from public.content_comments where parent_id = v_cm), coalesce(res.msg, 'ok'));
  select * into res from isolation_test.try('a_admin', format('select public.add_comment(%L, ''wrong thread'', %L)', i5, v_cm));
  perform isolation_test.record('review', 'add_comment', 'a_admin', 'a reply must belong to the same item', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.content_activity where content_item_id = i2 and kind = 'comment';
  perform isolation_test.record('review', 'content_activity', 'postgres', 'comments appear in the activity feed', v_n >= 2, 'rows=' || v_n);

  -- Notification preferences are honoured -------------------------------------------------------------------
  -- a_admin: no email for review requests. d_user: nothing at all. a_owner: profile switch off.
  select * into res from isolation_test.try('a_admin', format('insert into public.notification_prefs (org_id, user_id, type, in_app, email) values (%L, %L, ''assigned_for_review'', true, false)', v_a, v_admin));
  perform isolation_test.record('review', 'notification_prefs', 'a_admin', 'a member can set their own preference', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_admin', format('insert into public.notification_prefs (org_id, user_id, type, in_app, email) values (%L, %L, ''assigned_for_review'', true, false)', v_a, v_owner));
  perform isolation_test.record('review', 'notification_prefs', 'a_admin', 'but not someone else''s', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  insert into public.notification_prefs (org_id, user_id, type, in_app, email) values (v_a, v_reviewer, 'assigned_for_review', false, false);
  select count(*) into v_before from public.notifications where org_id = v_a and user_id = v_reviewer;

  insert into public.content_items (org_id, brand_id, type, status, title, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'Prefs', v_editor) returning id into v_k;
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_k));
  select email_state into v_state from public.notifications where org_id = v_a and user_id = v_admin and link like '%' || v_k::text;
  perform isolation_test.record('review', 'notifications', 'postgres', 'opted out of email: no email is queued', v_state = 'none', 'state=' || coalesce(v_state, 'no row'));
  select email_state into v_state from public.notifications where org_id = v_a and user_id = v_owner and link like '%' || v_k::text;
  perform isolation_test.record('review', 'notifications', 'postgres', 'default: an email is queued', v_state = 'pending', 'state=' || coalesce(v_state, 'no row'));
  select count(*) into v_n from public.notifications where org_id = v_a and user_id = v_reviewer;
  perform isolation_test.record('review', 'notifications', 'postgres', 'opted out of everything: no row at all', v_n = v_before, 'before=' || v_before || ' after=' || v_n);

  update public.profiles set email_notifications = false where id = v_owner;
  insert into public.content_items (org_id, brand_id, type, status, title, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'Prefs2', v_editor) returning id into v_k2;
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_k2));
  select email_state into v_state from public.notifications where org_id = v_a and user_id = v_owner and link like '%' || v_k2::text;
  perform isolation_test.record('review', 'notifications', 'postgres', 'the profile-level email switch is honoured too', v_state = 'none', 'state=' || coalesce(v_state, 'no row'));
  update public.profiles set email_notifications = true where id = v_owner;

  -- Notifications: private, in-app switch hides the row, email progress is server-owned
  update public.notification_prefs set in_app = false where org_id = v_a and user_id = v_owner and type = 'mentioned';
  select * into res from isolation_test.try('a_owner', format('update public.notifications set email_state = ''sent'' where org_id = %L', v_a));
  perform isolation_test.record('review', 'notifications', 'a_owner', 'email progress cannot be edited from the browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- AI revision (server only): new text, one more revision, item back to Ready ----------------------------
  select * into res from isolation_test.try('a_owner', format('select public.apply_content_revision(%L, %L, ''t'', ''b'', null, null, ''n'')', i5, v_owner));
  perform isolation_test.record('review', 'apply_content_revision', 'a_owner', 'browsers cannot call the revision writer', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select revision_count into v_rev from public.content_items where id = i5;
  select * into res from isolation_test.try('postgres', format('select public.apply_content_revision(%L, %L, ''Shorter title'', ''Shorter body'', array[''a''], ''Buy now'', ''make it shorter'')', i5, v_owner));
  select status, revision_count into v_status, v_n from public.content_items where id = i5 and body = 'Shorter body' and title = 'Shorter title';
  perform isolation_test.record('review', 'apply_content_revision', 'postgres', 'a revision rewrites the item, counts it and sets it back to Ready', res.state is null and v_status = 'ready' and v_n = v_rev + 1, coalesce(res.msg, 'status=' || coalesce(v_status, '?')));
  select * into res from isolation_test.try('postgres', format('select public.apply_content_revision(%L, %L, ''t'', ''b'', null, null, ''n'')', i3, v_owner));
  perform isolation_test.record('review', 'apply_content_revision', 'postgres', 'an approved item cannot be rewritten behind the reviewer''s back', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Email queue: server only; each pending email is handed out once; a stuck one comes back --------------------
  select * into res from isolation_test.try('a_owner', 'select * from public.claim_notification_emails(10)');
  perform isolation_test.record('review', 'claim_notification_emails', 'a_owner', 'browsers cannot claim emails', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.notifications where email_state = 'pending';
  v_n2 := 0; v_before := 0;
  loop
    with c as (select * from public.claim_notification_emails(100))
    select count(*), count(*) filter (where email is not null and email = isolation_test.email_of(c.id)) into v_rev, v_x2 from c;
    exit when v_rev = 0;
    v_n2 := v_n2 + v_x2; v_before := v_before + v_rev;
  end loop;
  perform isolation_test.record('review', 'claim_notification_emails', 'postgres', 'the worker claims every pending email, in batches, with the recipient address', v_n >= 1 and v_before = v_n and v_n2 = v_n, 'pending=' || v_n || ' claimed=' || v_before || ' with address=' || v_n2);
  select count(*) into v_n from public.claim_notification_emails(100);
  perform isolation_test.record('review', 'claim_notification_emails', 'postgres', 'an email already claimed is not handed out twice', v_n = 0, 'second claim=' || v_n);
  update public.notifications set emailed_at = now() - interval '20 minutes' where org_id = v_a and email_state = 'sending' and id = (select id from public.notifications where org_id = v_a and email_state = 'sending' limit 1);
  select count(*) into v_n from public.claim_notification_emails(100);
  perform isolation_test.record('review', 'claim_notification_emails', 'postgres', 'an email stuck in sending for 10 minutes is offered again', v_n = 1, 'reclaimed=' || v_n);

  -- Removing a member revokes the very next request ------------------------------------------------------------
  delete from public.memberships where org_id = v_a and user_id = v_editor;
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', i2));
  perform isolation_test.record('review', 'submit_for_review', 'c_user', 'a removed member can no longer submit', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_comment(%L, ''still here?'')', i2));
  perform isolation_test.record('review', 'add_comment', 'c_user', 'nor comment', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
end;
$$;

-- C17. Attachments, suspend and restore, transfer of ownership, preference-aware notifications (P08 part 2) ---------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_owner uuid := isolation_test.id('a_owner');
  v_admin uuid := isolation_test.id('a_admin');
  v_viewer uuid := isolation_test.id('a_viewer');
  v_editor uuid := isolation_test.id('c_user');
  v_reviewer uuid := isolation_test.id('d_user');
  v_outsider uuid := isolation_test.id('b_owner');
  it uuid; it_ok uuid; v_att uuid; v_att2 uuid;
  v_path text := 'org/' || isolation_test.id('org_a')::text || '/brand/' || isolation_test.id('brand_a')::text || '/pdf/' || gen_random_uuid()::text || '.pdf';
  v_other text := 'org/' || isolation_test.id('org_b')::text || '/brand/none/pdf/' || gen_random_uuid()::text || '.pdf';
  v_big text := 'org/' || isolation_test.id('org_a')::text || '/brand/' || isolation_test.id('brand_a')::text || '/pdf/' || gen_random_uuid()::text || '.pdf';
  res record; v_n int; v_n2 int; v_role text; v_status text;
begin
  -- the editor is a member again (C16 removed them)
  insert into public.memberships (org_id, user_id, role) values (v_a, v_editor, 'editor') on conflict (org_id, user_id) do update set role = 'editor', status = 'active';
  insert into public.feature_access (org_id, user_id, feature, level) values (v_a, v_editor, 'review', 'edit') on conflict (org_id, user_id, feature) do update set level = 'edit';

  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'AT1', 'attach me', v_editor) returning id into it;
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'draft', 'AT2', 'other', v_editor) returning id into it_ok;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes) values (v_a, v_brand_a, v_path, 'pdf', 'application/pdf', 123456);
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes) values (v_a, v_brand_a, v_big, 'pdf', 'application/pdf', 30000000);
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes) values (v_b, null, v_other, 'pdf', 'application/pdf', 1000);

  -- Attachments: refusals ---------------------------------------------------------------------------------------
  select * into res from isolation_test.try('a_viewer', format('select public.add_attachment(%L, ''brief'', null, ''https://example.com/brief'')', it));
  perform isolation_test.record('team', 'add_attachment', 'a_viewer', 'a viewer cannot attach', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.add_attachment(%L, ''brief'', null, ''https://example.com/brief'')', it));
  perform isolation_test.record('team', 'add_attachment', 'b_owner', 'another workspace cannot attach to our item', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('anon', format('select public.add_attachment(%L, ''brief'', null, ''https://example.com/brief'')', it));
  perform isolation_test.record('team', 'add_attachment', 'anon', 'signed-out callers refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''brief'', null, ''http://example.com/brief'')', it));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'a plain http link is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''brief'', null, ''javascript:alert(1)'')', it));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'a javascript link is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''brief'', null, ''https://exa mple.com'')', it));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'a link with spaces is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''brief'', %L, ''https://example.com/x'')', it, v_path));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'a file and a link together are refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''brief'')', it));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'neither a file nor a link is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''ghost'', %L)', it, 'org/' || v_a::text || '/brand/none/pdf/' || gen_random_uuid()::text || '.pdf'));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'a file that was never uploaded is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''theirs'', %L)', it, v_other));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'another workspace''s file cannot be attached', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''huge'', %L)', it, v_big));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'a file over 25 MB is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('insert into public.content_attachments (org_id, content_item_id, name, link_url) values (%L, %L, ''x'', ''https://example.com'')', v_a, it));
  perform isolation_test.record('team', 'content_attachments', 'c_user', 'browsers cannot insert attachment rows directly', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Attachments: allowed --------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''Brand brief'', null, ''https://www.canva.com/design/abc'')', it));
  select count(*) into v_n from public.content_attachments where content_item_id = it and link_url = 'https://www.canva.com/design/abc' and path is null;
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'positive control: an editor can attach a link', res.state is null and v_n = 1, coalesce(res.msg, 'rows=' || v_n));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''Spec sheet.pdf'', %L)', it, v_path));
  select count(*), max(size_bytes) into v_n, v_n2 from public.content_attachments where content_item_id = it and path = v_path;
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'positive control: an editor can attach an uploaded file; size and type come from the upload record', res.state is null and v_n = 1 and v_n2 = 123456, coalesce(res.msg, 'rows=' || v_n || ' size=' || v_n2));
  select count(*) into v_n from public.content_activity where content_item_id = it and kind = 'attached';
  perform isolation_test.record('team', 'content_activity', 'postgres', 'each attachment is written to the activity feed', v_n = 2, 'attached entries=' || v_n);
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.content_attachments where content_item_id = %L', it));
  v_n2 := isolation_test.count_as('b_owner', format('select count(*) from public.content_attachments where content_item_id = %L', it));
  perform isolation_test.record('team', 'content_attachments', 'a_viewer', 'members can read attachments; another workspace sees none', v_n = 2 and v_n2 = 0, 'member=' || v_n || ' outsider=' || v_n2);

  -- 25 at most
  insert into public.content_attachments (org_id, content_item_id, name, link_url, uploaded_by)
    select v_a, it, 'filler ' || g, 'https://example.com/' || g, v_editor from generate_series(1, 23) g;
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''one too many'', null, ''https://example.com/last'')', it));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'the 26th attachment is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- removing
  select id into v_att from public.content_attachments where content_item_id = it and link_url = 'https://www.canva.com/design/abc';
  select * into res from isolation_test.try('a_viewer', format('select public.remove_attachment(%L)', v_att));
  perform isolation_test.record('team', 'remove_attachment', 'a_viewer', 'a viewer cannot remove', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.remove_attachment(%L)', v_att));
  perform isolation_test.record('team', 'remove_attachment', 'b_owner', 'another workspace cannot remove', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.remove_attachment(%L)', v_att));
  select count(*) into v_n from public.content_attachments where id = v_att;
  perform isolation_test.record('team', 'remove_attachment', 'c_user', 'positive control: the person who added it can remove it', res.state is null and v_n = 0, coalesce(res.msg, 'left=' || v_n));
  select id into v_att2 from public.content_attachments where content_item_id = it and path = v_path;
  select * into res from isolation_test.try('d_user', format('select public.remove_attachment(%L)', v_att2));
  select count(*) into v_n from public.content_attachments where id = v_att2;
  perform isolation_test.record('team', 'remove_attachment', 'd_user', 'a reviewer can remove someone else''s attachment', res.state is null and v_n = 0, coalesce(res.msg, 'left=' || v_n));

  -- once approved, no more attachments
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'AT3', 'x', v_editor) returning id into it_ok;
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', it_ok));
  select * into res from isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', it_ok));
  select * into res from isolation_test.try('c_user', format('select public.add_attachment(%L, ''late'', null, ''https://example.com/late'')', it_ok));
  perform isolation_test.record('team', 'add_attachment', 'c_user', 'an approved item takes no more attachments', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- Suspend and restore ----------------------------------------------------------------------------------------
  select * into res from isolation_test.try('c_user', format('update public.memberships set status = ''suspended'' where org_id = %L and user_id = %L', v_a, v_viewer));
  select status into v_status from public.memberships where org_id = v_a and user_id = v_viewer;
  perform isolation_test.record('team', 'memberships', 'c_user', 'an editor cannot suspend anyone', v_status = 'active', 'status=' || v_status);

  select * into res from isolation_test.try('a_admin', format('update public.memberships set status = ''suspended'' where org_id = %L and user_id = %L', v_a, v_owner));
  select status into v_status from public.memberships where org_id = v_a and user_id = v_owner;
  perform isolation_test.record('team', 'memberships', 'a_admin', 'an admin cannot suspend the owner', v_status = 'active', 'status=' || v_status);

  select * into res from isolation_test.try('a_owner', format('update public.memberships set status = ''suspended'' where org_id = %L and user_id = %L', v_a, v_owner));
  select status into v_status from public.memberships where org_id = v_a and user_id = v_owner;
  perform isolation_test.record('team', 'memberships', 'a_owner', 'the only owner cannot suspend themselves', v_status = 'active', coalesce(res.msg, 'status=' || v_status));

  select * into res from isolation_test.try('a_admin', format('update public.memberships set status = ''suspended'' where org_id = %L and user_id = %L', v_a, v_editor));
  select status into v_status from public.memberships where org_id = v_a and user_id = v_editor;
  perform isolation_test.record('team', 'memberships', 'a_admin', 'positive control: an admin can suspend an editor', res.state is null and v_status = 'suspended', coalesce(res.msg, 'status=' || v_status));
  select count(*) into v_n from public.audit_log where org_id = v_a and action = 'membership.updated' and target_id = v_editor::text and metadata->>'new_status' = 'suspended';
  perform isolation_test.record('team', 'audit_log', 'postgres', 'suspending is audited', v_n >= 1, 'entries=' || v_n);

  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', it));
  perform isolation_test.record('team', 'submit_for_review', 'c_user', 'a suspended member is refused on the next request', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  v_n := isolation_test.count_as('c_user', format('select count(*) from public.content_items where org_id = %L', v_a));
  perform isolation_test.record('team', 'content_items', 'c_user', 'and sees nothing of the workspace', v_n = 0, 'rows=' || v_n);

  select * into res from isolation_test.try('a_admin', format('update public.memberships set status = ''active'' where org_id = %L and user_id = %L', v_a, v_editor));
  select status into v_status from public.memberships where org_id = v_a and user_id = v_editor;
  v_n := isolation_test.count_as('c_user', format('select count(*) from public.content_items where org_id = %L', v_a));
  perform isolation_test.record('team', 'memberships', 'a_admin', 'restoring brings access back', res.state is null and v_status = 'active' and v_n > 0, coalesce(res.msg, 'status=' || v_status || ' rows=' || v_n));

  -- Transfer ownership ----------------------------------------------------------------------------------------
  select * into res from isolation_test.try('a_admin', format('select public.transfer_ownership(%L, %L)', v_a, v_admin));
  perform isolation_test.record('team', 'transfer_ownership', 'a_admin', 'an admin cannot take ownership', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.transfer_ownership(%L, %L)', v_a, v_editor));
  perform isolation_test.record('team', 'transfer_ownership', 'c_user', 'an editor cannot take ownership', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.transfer_ownership(%L, %L)', v_a, v_outsider));
  perform isolation_test.record('team', 'transfer_ownership', 'b_owner', 'another workspace''s owner cannot take ours', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('anon', format('select public.transfer_ownership(%L, %L)', v_a, v_admin));
  perform isolation_test.record('team', 'transfer_ownership', 'anon', 'signed-out callers refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.transfer_ownership(%L, %L)', v_a, v_owner));
  perform isolation_test.record('team', 'transfer_ownership', 'a_owner', 'transferring to yourself is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.transfer_ownership(%L, %L)', v_a, v_outsider));
  perform isolation_test.record('team', 'transfer_ownership', 'a_owner', 'the new owner must already be a member', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.memberships set status = 'suspended' where org_id = v_a and user_id = v_viewer;
  select * into res from isolation_test.try('a_owner', format('select public.transfer_ownership(%L, %L)', v_a, v_viewer));
  perform isolation_test.record('team', 'transfer_ownership', 'a_owner', 'a suspended member cannot become owner', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.memberships set status = 'active' where org_id = v_a and user_id = v_viewer;

  select * into res from isolation_test.try('a_owner', format('select public.transfer_ownership(%L, %L)', v_a, v_admin));
  select role::text into v_role from public.memberships where org_id = v_a and user_id = v_admin;
  select count(*) into v_n from public.memberships where org_id = v_a and role = 'owner' and status = 'active';
  select role::text into v_status from public.memberships where org_id = v_a and user_id = v_owner;
  perform isolation_test.record('team', 'transfer_ownership', 'a_owner', 'positive control: the owner hands over; the old owner becomes admin; one owner remains', res.state is null and v_role = 'owner' and v_status = 'admin' and v_n = 1, coalesce(res.msg, 'new=' || v_role || ' old=' || v_status || ' owners=' || v_n));
  select count(*) into v_n from public.audit_log where org_id = v_a and action = 'ownership.transferred' and actor_id = v_owner and target_id = v_admin::text;
  perform isolation_test.record('team', 'audit_log', 'postgres', 'the transfer is audited', v_n = 1, 'entries=' || v_n);
  select count(*) into v_n from public.feature_access where org_id = v_a and user_id = v_admin and level = 'full';
  perform isolation_test.record('team', 'feature_access', 'postgres', 'the new owner has Full on every feature', v_n = 17, 'full rows=' || v_n);
  select * into res from isolation_test.try('a_owner', format('select public.transfer_ownership(%L, %L)', v_a, v_viewer));
  perform isolation_test.record('team', 'transfer_ownership', 'a_owner', 'the old owner can no longer transfer', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  -- hand it back so the rest of the suite sees the original owner
  select * into res from isolation_test.try('a_admin', format('select public.transfer_ownership(%L, %L)', v_a, v_owner));
  select role::text into v_role from public.memberships where org_id = v_a and user_id = v_owner;
  perform isolation_test.record('team', 'transfer_ownership', 'a_admin', 'the new owner can hand it back', res.state is null and v_role = 'owner', coalesce(res.msg, 'role=' || v_role));

  -- Notifications from server code honour preferences ---------------------------------------------------------
  insert into public.notification_prefs (org_id, user_id, type, in_app, email) values (v_a, v_reviewer, 'trend_alert', false, false)
    on conflict (org_id, user_id, type) do update set in_app = false, email = false;
  select * into res from isolation_test.try('a_owner', 'select public.notify_many(''[]''::jsonb)');
  perform isolation_test.record('team', 'notify_many', 'a_owner', 'browsers cannot call notify_many', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select public.notify_many(jsonb_build_array(
    jsonb_build_object('org_id', v_a, 'user_id', v_owner, 'type', 'trend_alert', 'title', 'Spike: test', 'body', 'b', 'link', '/trend-alerts'),
    jsonb_build_object('org_id', v_a, 'user_id', v_reviewer, 'type', 'trend_alert', 'title', 'Spike: test', 'body', 'b', 'link', '/trend-alerts'),
    jsonb_build_object('org_id', v_a, 'user_id', v_outsider, 'type', 'trend_alert', 'title', 'Spike: test', 'body', 'b', 'link', '/trend-alerts'))) into v_n;
  select count(*) into v_n2 from public.notifications where org_id = v_a and title = 'Spike: test';
  perform isolation_test.record('team', 'notify_many', 'postgres', 'a person who switched the type off gets nothing; a non-member gets nothing', v_n = 1 and v_n2 = 1, 'created=' || v_n || ' rows=' || v_n2);
  select count(*) into v_n from public.notifications where org_id = v_a and title = 'Spike: test' and email_state = 'none' and user_id = v_owner;
  perform isolation_test.record('team', 'notify_many', 'postgres', 'trend notifications never queue a second email', v_n = 1, 'rows=' || v_n);
end;
$$;

-- C18. Approval cannot be bypassed: writers cannot approve their own work; a changed post needs a new review ------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_brand_a uuid := isolation_test.id('brand_a');
  v_owner uuid := isolation_test.id('a_owner');
  v_admin uuid := isolation_test.id('a_admin');
  v_editor uuid := isolation_test.id('c_user');
  res record; v_n int; v_n2 int; v_status text; v_edited uuid; v_req uuid;
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; v_studio uuid; v_car uuid; v_video uuid; v_item uuid;
  v_pub uuid; v_org2 uuid; v_brand2 uuid;
  v_path text := 'org/' || isolation_test.id('org_a')::text || '/c18/';
  v_outline jsonb := '[{"type":"cover","headline":"A"},{"type":"step","heading":"B","items":[{"heading":"b"}]},{"type":"cta","headline":"C","action":"Go"}]';
begin
  -- Writers cannot approve their own work (maker-checker) -------------------------------------------------------
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'MC1', 'written by the admin', v_admin) returning id into i1;
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L, %L)', i1, v_admin));
  perform isolation_test.record('approval', 'submit_for_review', 'c_user', 'the writer cannot be chosen as reviewer', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  if res.state is null then perform isolation_test.try('c_user', format('select public.cancel_review(%L)', i1)); end if;
  delete from public.notifications where org_id = v_a and link = '/review?item=' || i1::text;
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.record('approval', 'submit_for_review', 'c_user', 'positive control: someone else can send it for review', res.state is null, coalesce(res.msg, ''));
  select count(*) filter (where user_id = v_admin), count(*) filter (where user_id <> v_admin) into v_n, v_n2
    from public.notifications where org_id = v_a and type = 'assigned_for_review' and link = '/review?item=' || i1::text;
  perform isolation_test.record('approval', 'notifications', 'postgres', 'the writer is not asked to review; the other approvers are', v_n = 0 and v_n2 >= 1, 'writer=' || v_n || ' others=' || v_n2);
  select * into res from isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', i1));
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('approval', 'decide_review', 'a_admin', 'the writer cannot approve their own post', res.state is not null and v_status = 'in_review', coalesce(res.msg, 'ACCEPTED status=' || v_status));
  select * into res from isolation_test.try('a_admin', format('select 1 from public.decide_reviews(array[%L]::uuid[], ''approve'') where ok', i1));
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('approval', 'decide_reviews', 'a_admin', 'nor through bulk approve', coalesce(res.rows_affected, 0) = 0 and v_status = 'in_review', 'approved rows=' || coalesce(res.rows_affected, 0) || ' status=' || v_status);
  select * into res from isolation_test.try('postgres', format('update public.review_requests set status = ''approved'', decided_by = %L, decided_at = now() where content_item_id = %L and status = ''pending''', v_admin, i1));
  perform isolation_test.record('approval', 'review_requests', 'postgres', 'the database refuses it even for server code', res.state is not null or coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'ACCEPTED rows=' || res.rows_affected));
  select * into res from isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i1));
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('approval', 'decide_review', 'd_user', 'positive control: another reviewer approves it', v_status = 'approved', coalesce(res.msg, 'status=' || v_status));

  -- the last person to change the post cannot approve it either
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'MC2', 'by the editor', v_editor) returning id into i2;
  select * into res from isolation_test.try('postgres', format('select public.apply_content_revision(%L, %L, ''MC2'', ''rewritten for the owner'', null, null, ''shorter'')', i2, v_owner));
  select * into res from isolation_test.try('c_user', format('select public.submit_for_review(%L)', i2));
  select * into res from isolation_test.try('a_owner', format('select public.decide_review(%L, ''approve'')', i2));
  select status into v_status from public.content_items where id = i2;
  perform isolation_test.record('approval', 'decide_review', 'a_owner', 'the person who asked for the last AI rewrite cannot approve it', res.state is not null and v_status = 'in_review', coalesce(res.msg, 'ACCEPTED status=' || v_status));
  select * into res from isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', i2));
  select status into v_status from public.content_items where id = i2;
  perform isolation_test.record('approval', 'decide_review', 'a_admin', 'positive control: someone who did not write it approves', res.state is null and v_status = 'approved', coalesce(res.msg, 'status=' || v_status));

  -- A changed post needs a new review: Studio ---------------------------------------------------------------------
  insert into public.studio_jobs (org_id, brand_id, status, topic, platform, aspect_ratio, style_id, model, image_prompt, copy, outputs)
    values (v_a, v_brand_a, 'done', 'C18 studio', 'instagram', '4:5', 'editorial-photo', 'gpt-image-1-mini', 'p', '{"hook":"H1","body":"first text"}',
      jsonb_build_array(jsonb_build_object('path', v_path || 's1.jpg', 'width', 100, 'height', 100))) returning id into v_studio;
  select * into res from isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_studio));
  select content_item_id into v_item from public.studio_jobs where id = v_studio;
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_item));
  perform isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', v_item));
  select status into v_status from public.content_items where id = v_item;
  perform isolation_test.record('approval', 'save_studio_to_content', 'a_admin', 'positive control: the saved post is approved', v_status = 'approved', 'status=' || coalesce(v_status, '-'));
  update public.studio_jobs set copy = '{"hook":"H2","body":"changed after approval"}' where id = v_studio;
  select * into res from isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_studio));
  select status into v_status from public.content_items where id = v_item;
  perform isolation_test.record('approval', 'save_studio_to_content', 'a_owner', 'saving new text over an approved post takes the approval away', res.state is null and v_status = 'ready', coalesce(res.msg, 'status=' || v_status));
  select count(*) into v_n from public.content_activity where content_item_id = v_item and kind = 'reopened';
  perform isolation_test.record('approval', 'content_activity', 'postgres', 'and the history says so', v_n = 1, 'entries=' || v_n);

  -- while it waits for review
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_item));
  update public.studio_jobs set copy = '{"hook":"H3","body":"changed while waiting"}' where id = v_studio;
  perform isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_studio));
  select status into v_status from public.content_items where id = v_item;
  select count(*) into v_n from public.review_requests where content_item_id = v_item and status = 'pending';
  perform isolation_test.record('approval', 'save_studio_to_content', 'a_owner', 'changing a post that waits for review withdraws the request', v_status = 'ready' and v_n = 0, 'status=' || v_status || ' pending=' || v_n);

  -- only the picture changes
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_item));
  perform isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', v_item));
  update public.studio_jobs set outputs = jsonb_build_array(jsonb_build_object('path', v_path || 'swapped.jpg', 'width', 100, 'height', 100)) where id = v_studio;
  perform isolation_test.try('a_owner', format('select public.save_studio_to_content(%L, 0)', v_studio));
  select status into v_status from public.content_items where id = v_item;
  perform isolation_test.record('approval', 'save_studio_to_content', 'a_owner', 'swapping only the picture takes the approval away', v_status = 'ready', 'status=' || v_status);

  -- Carousel Studio and Video Studio saves
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, outline, copy, outputs)
    values (v_a, v_brand_a, 'done', 'C18 carousel', 'instagram', v_outline, '{"body":"one"}',
      jsonb_build_object('slides', jsonb_build_array(jsonb_build_object('idx', 0, 'png_path', v_path || 'c1.png', 'thumb_path', v_path || 'c1t.png')))) returning id into v_car;
  perform isolation_test.try('a_owner', format('select public.save_carousel_to_content(%L)', v_car));
  select content_item_id into v_item from public.carousel_jobs where id = v_car;
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_item));
  perform isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', v_item));
  update public.carousel_jobs set copy = '{"body":"two"}' where id = v_car;
  select * into res from isolation_test.try('a_owner', format('select public.save_carousel_to_content(%L)', v_car));
  select status into v_status from public.content_items where id = v_item;
  perform isolation_test.record('approval', 'save_carousel_to_content', 'a_owner', 'saving over an approved carousel takes the approval away', res.state is null and v_status = 'ready', coalesce(res.msg, 'status=' || coalesce(v_status, '-')));

  insert into public.video_jobs (org_id, brand_id, status, mode, video_type, topic, platform, engine, resolution, shots, copy, outputs)
    values (v_a, v_brand_a, 'done', 'clips', 'problem-fix', 'C18 video', 'instagram', 'gemini-omni-1.2-flash', '720p', '[]', '{"title":"V","body":"one"}',
      jsonb_build_object('video_path', v_path || 'v1.mp4', 'width', 720, 'height', 1280)) returning id into v_video;
  perform isolation_test.try('a_owner', format('select public.save_video_to_content(%L)', v_video));
  select content_item_id into v_item from public.video_jobs where id = v_video;
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_item));
  perform isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', v_item));
  update public.video_jobs set outputs = jsonb_build_object('video_path', v_path || 'v2.mp4', 'width', 720, 'height', 1280) where id = v_video;
  select * into res from isolation_test.try('a_owner', format('select public.save_video_to_content(%L)', v_video));
  select status into v_status from public.content_items where id = v_item;
  perform isolation_test.record('approval', 'save_video_to_content', 'a_owner', 'saving a new video over an approved one takes the approval away', res.state is null and v_status = 'ready', coalesce(res.msg, 'status=' || coalesce(v_status, '-')));

  -- the rule holds for server code too
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', i2));
  update public.content_items set body = 'server edit' where id = i1;
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('approval', 'content_items', 'postgres', 'a direct server edit of an approved post takes the approval away', v_status = 'ready', 'status=' || v_status);
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i1));
  update public.content_items set revision_count = revision_count + 1, reviewer_id = v_owner where id = i1;
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('approval', 'content_items', 'postgres', 'positive control: bookkeeping changes keep the approval', v_status = 'approved', 'status=' || v_status);
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (v_a, i1, 3, 'image', v_path || 'extra.jpg');
  select status into v_status from public.content_items where id = i1;
  perform isolation_test.record('approval', 'content_item_media', 'postgres', 'adding a picture to an approved post takes the approval away', v_status = 'ready', 'status=' || v_status);

  -- Published posts are frozen -------------------------------------------------------------------------------------
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'image', 'ready', 'PUB', 'live text', v_editor) returning id into v_pub;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (v_a, v_pub, 0, 'image', v_path || 'live.jpg');
  update public.content_items set status = 'published' where id = v_pub;
  select * into res from isolation_test.try('postgres', format('update public.content_items set body = ''rewritten'' where id = %L', v_pub));
  perform isolation_test.record('approval', 'content_items', 'postgres', 'the text of a published post cannot change', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('delete from public.content_item_media where content_item_id = %L', v_pub));
  perform isolation_test.record('approval', 'content_item_media', 'postgres', 'nor can its pictures', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('delete from public.content_items where id = %L', v_pub));
  perform isolation_test.record('approval', 'content_items', 'postgres', 'positive control: a published post can still be deleted with its media', res.state is null and res.rows_affected = 1, coalesce(res.msg, ''));

  insert into public.organizations (name, slug, created_by) values ('C18 disposable', 'iso-c18', v_owner) returning id into v_org2;
  insert into public.memberships (org_id, user_id, role) values (v_org2, v_owner, 'owner');
  insert into public.brands (org_id, name) values (v_org2, 'C18 brand') returning id into v_brand2;
  insert into public.content_items (org_id, brand_id, type, status, title, body) values (v_org2, v_brand2, 'image', 'ready', 'gone', 'x') returning id into v_pub;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (v_org2, v_pub, 0, 'image', 'org/' || v_org2 || '/a.jpg');
  update public.content_items set status = 'published' where id = v_pub;
  select * into res from isolation_test.try('postgres', format('delete from public.organizations where id = %L', v_org2));
  perform isolation_test.record('approval', 'organizations', 'postgres', 'closing an account with published posts still works', res.state is null, coalesce(res.msg, ''));

  -- Starter: one person may approve their own work, but a change still needs a new approval -------------------------
  update public.organizations set plan_id = 'starter' where id = v_a;
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand_a, 'caption', 'ready', 'ST', 'mine', v_owner) returning id into i3;
  perform isolation_test.try('a_owner', format('select public.submit_for_review(%L)', i3));
  select * into res from isolation_test.try('a_owner', format('select public.decide_review(%L, ''approve'')', i3));
  select status into v_status from public.content_items where id = i3;
  perform isolation_test.record('approval', 'decide_review', 'a_owner', 'positive control: on Starter the writer can approve', res.state is null and v_status = 'approved', coalesce(res.msg, 'status=' || v_status));
  update public.content_items set body = 'changed' where id = i3;
  select status into v_status from public.content_items where id = i3;
  perform isolation_test.record('approval', 'content_items', 'postgres', 'on Starter a changed post needs approval again', v_status = 'ready', 'status=' || v_status);
  update public.organizations set plan_id = 'trial' where id = v_a;
end;
$$;

-- C19. Only approved posts reach Publishing -------------------------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a');
  v_acct uuid := isolation_test.id('acct_a');
  v_owner uuid := isolation_test.id('a_owner');
  v_admin uuid := isolation_test.id('a_admin');
  v_editor uuid := isolation_test.id('c_user');
  v_path text := 'org/' || isolation_test.id('org_a')::text || '/c19/';
  v_at text := 'now() + interval ''1 hour''';
  res record; v_n int; v_status text; v_caption text; v_media jsonb; v_opts jsonb; v_code text; v_msg text; v_item_status text; v_appr timestamptz;
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; i_b uuid; v_acct2 uuid; v_typed uuid; v_post uuid; v_post2 uuid; v_manual uuid; v_asset uuid; v_asset_b uuid;
  v_org2 uuid; v_brand2 uuid; v_acct_solo uuid; v_solo uuid;
  -- insert a post for org A: content item (or null), status, time expression, caption
  v_ins text;
begin
  v_ins := 'insert into public.scheduled_posts (org_id, brand_id, social_account_id, content_item_id, status, scheduled_for, caption, created_by) values ('
    || quote_literal(v_a) || ',' || quote_literal(v_brand) || ',' || quote_literal(v_acct) || ',%s,%L,%s,%L,' || quote_literal(v_admin) || ')';

  -- a post typed straight into Publishing (two-person plan) ----------------------------------------------------
  select * into res from isolation_test.try('a_admin', format(v_ins, 'null', 'scheduled', v_at, 'c19 typed'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'a typed post cannot be scheduled without approval', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format(v_ins, 'null', 'draft', 'null', 'c19 typed draft'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'positive control: it can be kept as a draft', res.state is null, coalesce(res.msg, ''));
  select id into v_typed from public.scheduled_posts where org_id = v_a and caption = 'c19 typed draft';
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = %s where id = %L', v_at, v_typed));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'nor can the draft be scheduled later', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = now() where id = %L', v_typed));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'postgres', '"post now" by server code is held to the same rule', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set media = %L::jsonb where id = %L', jsonb_build_array(jsonb_build_object('path', 'org/' || v_b || '/x.jpg', 'kind', 'image')), v_typed));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'a file path cannot be written into a post by hand', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- a post made from content ------------------------------------------------------------------------------------
  insert into public.content_items (org_id, brand_id, type, status, title, body, hashtags, cta, created_by)
    values (v_a, v_brand, 'image', 'ready', 'C19 label', 'approved words', array['#one', '#two'], 'Book a call', v_editor) returning id into i1;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (v_a, i1, 0, 'image', v_path || 'one.jpg');

  select * into res from isolation_test.try('a_admin', format(v_ins, quote_literal(i1), 'scheduled', v_at, 'x'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'an item nobody approved cannot be scheduled', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  select * into res from isolation_test.try('a_admin', format(v_ins, quote_literal(i1), 'scheduled', v_at, 'x'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'nor while it waits for review', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i1));
  select approved_at into v_appr from public.content_items where id = i1;
  perform isolation_test.record('publish_approval', 'content_items', 'postgres', 'approval is recorded on the item', v_appr is not null);

  select * into res from isolation_test.try('a_admin', format(v_ins, quote_literal(i1), 'scheduled', v_at, 'something else entirely'));
  select id, caption, media into v_post, v_caption, v_media from public.scheduled_posts where content_item_id = i1;
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'positive control: the approved item can be scheduled', res.state is null and v_post is not null, coalesce(res.msg, ''));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'the text posted is the approved text, not what the browser sent',
    v_caption = E'approved words\n\nBook a call\n\n#one #two', coalesce(v_caption, '-'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'the pictures posted are the approved pictures',
    v_media = jsonb_build_array(jsonb_build_object('path', v_path || 'one.jpg', 'kind', 'image')), coalesce(v_media::text, '-'));
  perform isolation_test.try('a_admin', format('update public.scheduled_posts set caption = ''edited after approval'', platform_options = ''{"first_comment":"unreviewed"}'' where id = %L', v_post));
  select caption, platform_options into v_caption, v_opts from public.scheduled_posts where id = v_post;
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'a scheduled post cannot be reworded or given extra text',
    v_caption like 'approved words%' and v_opts = '{}'::jsonb, coalesce(v_caption, '-') || ' ' || coalesce(v_opts::text, '-'));
  perform isolation_test.try('a_admin', format('update public.scheduled_posts set platform_options = ''{"placement":"story","first_comment":"unreviewed"}'' where id = %L', v_post));
  select platform_options into v_opts from public.scheduled_posts where id = v_post;
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'the Instagram Story choice is kept, and nothing else with it',
    v_opts = '{"placement":"story"}'::jsonb, coalesce(v_opts::text, '-'));
  perform isolation_test.try('a_admin', format('update public.scheduled_posts set platform_options = ''{"placement":"story","made_with_ai":true,"first_comment":"unreviewed"}'' where id = %L', v_post));
  select platform_options into v_opts from public.scheduled_posts where id = v_post;
  perform isolation_test.record('publish', 'guard_post_approval', 'a_admin', 'and so is "made with AI"', v_opts = '{"placement":"story","made_with_ai":true}'::jsonb, coalesce(v_opts::text, '-'));
  perform isolation_test.try('a_admin', format('update public.scheduled_posts set platform_options = ''{"made_with_ai":"unreviewed words"}'' where id = %L', v_post));
  select platform_options into v_opts from public.scheduled_posts where id = v_post;
  perform isolation_test.record('publish', 'guard_post_approval', 'a_admin', 'but only as yes', v_opts = '{}'::jsonb, coalesce(v_opts::text, '-'));
  perform isolation_test.try('a_admin', format('update public.scheduled_posts set platform_options = ''{}'' where id = %L', v_post));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set content_item_id = null where id = %L', v_post));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'nor detached from what was approved', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select status into v_item_status from public.content_items where id = i1;
  perform isolation_test.record('publish_approval', 'content_items', 'postgres', 'the item shows as scheduled', v_item_status = 'scheduled', 'status=' || v_item_status);

  perform isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''canceled'', scheduled_for = null where id = %L', v_post));
  select status, approved_at into v_item_status, v_appr from public.content_items where id = i1;
  perform isolation_test.record('publish_approval', 'content_items', 'postgres', 'cancelling leaves the item approved', v_item_status = 'approved' and v_appr is not null, 'status=' || v_item_status);

  -- a change takes it off the schedule
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = %s where id = %L', v_at, v_post));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'positive control: it can be scheduled again', res.state is null, coalesce(res.msg, ''));
  update public.content_items set body = 'changed words' where id = i1;
  select status, last_error_code into v_status, v_code from public.scheduled_posts where id = v_post;
  select status, approved_at into v_item_status, v_appr from public.content_items where id = i1;
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'postgres', 'changing the item takes its post off the schedule, with the reason',
    v_status = 'draft' and v_code = 'CONTENT_CHANGED', 'status=' || v_status || ' code=' || coalesce(v_code, '-'));
  perform isolation_test.record('publish_approval', 'content_items', 'postgres', 'and the approval is gone', v_item_status = 'ready' and v_appr is null, 'status=' || v_item_status);
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = %s where id = %L', v_at, v_post));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'it cannot go back on until approved again', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i1));
  select * into res from isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = %s where id = %L', v_at, v_post));
  select caption into v_caption from public.scheduled_posts where id = v_post;
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'after a new approval it posts the new text', res.state is null and v_caption like 'changed words%', coalesce(res.msg, v_caption));
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (v_a, i1, 1, 'image', v_path || 'two.jpg');
  select status into v_status from public.scheduled_posts where id = v_post;
  perform isolation_test.record('publish_approval', 'content_item_media', 'postgres', 'adding a picture also takes the post off the schedule', v_status = 'draft', 'status=' || v_status);

  -- publishing keeps the item in step
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.try('a_admin', format('update public.scheduled_posts set status = ''scheduled'', scheduled_for = %s where id = %L', v_at, v_post));
  update public.scheduled_posts set scheduled_for = now() - interval '1 minute' where id = v_post;
  perform public.claim_due_posts(100);
  select status into v_status from public.scheduled_posts where id = v_post;
  perform isolation_test.record('publish_approval', 'claim_due_posts', 'postgres', 'positive control: an approved post is picked up', v_status = 'publishing', 'status=' || v_status);
  update public.scheduled_posts set status = 'published', provider_post_id = 'c19-1', published_at = now() where id = v_post;
  select status into v_item_status from public.content_items where id = i1;
  perform isolation_test.record('publish_approval', 'content_items', 'postgres', 'the item shows as published', v_item_status = 'published', 'status=' || v_item_status);
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name, status)
    values (v_a, v_brand, 'fake', 'c19-second', 'linkedin', 'C19 second', 'disconnected') returning id into v_acct2;
  select * into res from isolation_test.try('a_admin', format(
    'insert into public.scheduled_posts (org_id, brand_id, social_account_id, content_item_id, status, scheduled_for) values (%L, %L, %L, %L, ''scheduled'', %s)',
    v_a, v_brand, v_acct2, i1, v_at));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'an approved, published item can also go to another channel', res.state is null, coalesce(res.msg, ''));

  -- the engine refuses anything unapproved that is already on the schedule
  update public.organizations set plan_id = 'starter' where id = v_a;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for)
    values (v_a, v_brand, v_acct, 'c19 from starter', 'scheduled', now() - interval '1 minute') returning id into v_post2;
  update public.organizations set plan_id = 'trial' where id = v_a;
  perform public.claim_due_posts(100);
  select status, last_error_code, last_error_message into v_status, v_code, v_msg from public.scheduled_posts where id = v_post2;
  perform isolation_test.record('publish_approval', 'claim_due_posts', 'postgres', 'an unapproved post is not sent and says why',
    v_status = 'failed' and v_code = 'NOT_APPROVED' and length(coalesce(v_msg, '')) > 10, 'status=' || v_status || ' code=' || coalesce(v_code, '-'));

  -- other workspaces
  insert into public.content_items (org_id, brand_id, type, status, body) values (v_b, isolation_test.id('brand_b'), 'caption', 'ready', 'org b secret') returning id into i_b;
  select * into res from isolation_test.try('a_admin', format(v_ins, quote_literal(i_b), 'draft', 'null', 'x'));
  select count(*) into v_n from public.scheduled_posts where org_id = v_a and (content_item_id = i_b or caption like '%org b secret%');
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'another workspace''s content cannot be pulled into a post', res.state is not null and v_n = 0, coalesce(res.msg, 'ACCEPTED'));

  -- deleting the content cancels what was waiting
  insert into public.content_items (org_id, brand_id, type, status, body, created_by) values (v_a, v_brand, 'caption', 'ready', 'to be deleted', v_editor) returning id into i2;
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', i2));
  perform isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i2));
  perform isolation_test.try('a_admin', format(v_ins, quote_literal(i2), 'scheduled', v_at, 'x'));
  select id into v_post2 from public.scheduled_posts where content_item_id = i2;
  select * into res from isolation_test.try('a_owner', format('delete from public.content_items where id = %L', i2));
  select status into v_status from public.scheduled_posts where id = v_post2;
  perform isolation_test.record('publish_approval', 'content_items', 'a_owner', 'deleting the content cancels its scheduled post', res.state is null and v_status = 'canceled', coalesce(res.msg, 'status=' || coalesce(v_status, '-')));

  -- only owners and admins may delete content that is waiting to be published
  insert into public.content_items (org_id, brand_id, type, status, body, created_by) values (v_a, v_brand, 'caption', 'ready', 'not yours to delete', v_editor) returning id into i2;
  select * into res from isolation_test.try('c_user', format('delete from public.content_items where id = %L', i2));
  select count(*) into v_n from public.content_items where id = i2;
  perform isolation_test.record('publish_approval', 'content_items', 'c_user', 'an editor cannot delete content, even their own', v_n = 1 and coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || coalesce(res.rows_affected, 0)));

  -- Starter: no approval needed, but a sent-back post stays held
  update public.organizations set plan_id = 'starter' where id = v_a;
  select * into res from isolation_test.try('a_admin', format(v_ins, 'null', 'scheduled', v_at, 'c19 starter typed'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'Starter: a typed post can be scheduled directly', res.state is null, coalesce(res.msg, ''));
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by) values (v_a, v_brand, 'caption', 'ready', 'S', 'starter words', v_editor) returning id into i3;
  select * into res from isolation_test.try('a_admin', format(v_ins, quote_literal(i3), 'scheduled', v_at, 'x'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'Starter: ready content can be scheduled directly', res.state is null, coalesce(res.msg, ''));
  insert into public.content_items (org_id, brand_id, type, status, body, created_by) values (v_a, v_brand, 'caption', 'rejected', 'sent back', v_editor) returning id into i4;
  select * into res from isolation_test.try('a_admin', format(v_ins, quote_literal(i4), 'scheduled', v_at, 'x'));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_admin', 'a sent-back post cannot be scheduled on any plan', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.organizations set plan_id = 'trial' where id = v_a;

  -- typing a post into the composer makes content that goes to review ------------------------------------------
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes) values
    (v_a, v_brand, v_path || 'upload.jpg', 'post-image', 'image/jpeg', 10) returning id into v_asset;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes) values
    (v_b, isolation_test.id('brand_b'), 'org/' || v_b || '/c19/b.jpg', 'post-image', 'image/jpeg', 10) returning id into v_asset_b;
  select * into res from isolation_test.try('a_admin', format('select public.create_manual_content(%L, ''Typed words'', array[''#t''], ''instagram'', array[%L]::uuid[])', v_brand, v_asset));
  select id into v_manual from public.content_items where org_id = v_a and body = 'Typed words';
  select count(*) into v_n from public.content_items c where c.id = v_manual and c.status = 'ready' and c.created_by = v_admin and c.type = 'image' and public.post_caption(c) = E'Typed words\n\n#t';
  perform isolation_test.record('publish_approval', 'create_manual_content', 'a_admin', 'positive control: typed text and upload become ready content', res.state is null and v_n = 1, coalesce(res.msg, 'rows=' || v_n));
  select count(*) into v_n from public.content_item_media where content_item_id = v_manual and path = v_path || 'upload.jpg' and kind = 'image';
  perform isolation_test.record('publish_approval', 'content_item_media', 'postgres', 'with the uploaded picture on it', v_n = 1, 'rows=' || v_n);
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', v_manual));
  select * into res from isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', v_manual));
  perform isolation_test.record('publish_approval', 'decide_review', 'a_admin', 'the person who typed it cannot approve it while others can', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  v_n := isolation_test.count_as('a_admin', format('select public.can_self_approve(%L)::int', v_a));
  perform isolation_test.record('publish_approval', 'can_self_approve', 'a_admin', 'no self-approval where a second approver exists', v_n = 0, 'value=' || v_n);
  select * into res from isolation_test.try('a_viewer', format('select public.create_manual_content(%L, ''viewer words'')', v_brand));
  perform isolation_test.record('publish_approval', 'create_manual_content', 'a_viewer', 'a viewer cannot create content', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.create_manual_content(%L, ''intruder'')', v_brand));
  perform isolation_test.record('publish_approval', 'create_manual_content', 'b_owner', 'another workspace cannot create content here', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('select public.create_manual_content(%L, ''stolen picture'', ''{}'', null, array[%L]::uuid[])', v_brand, v_asset_b));
  select count(*) into v_n from public.content_items where org_id = v_a and body = 'stolen picture';
  perform isolation_test.record('publish_approval', 'create_manual_content', 'a_admin', 'another workspace''s file cannot be attached', res.state is not null and v_n = 0, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('select public.create_manual_content(%L, ''   '')', v_brand));
  perform isolation_test.record('publish_approval', 'create_manual_content', 'a_admin', 'an empty post is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('publish_approval', 'create_manual_content', 'anon', 'cannot execute signed out',
    not has_function_privilege('anon', 'public.create_manual_content(uuid, text, text[], text, uuid[])', 'execute'));
  insert into public.content_items (org_id, brand_id, type, status, title, body, title_in_caption)
    values (v_a, v_brand, 'caption', 'ready', 'The hook', 'The body', true);
  select count(*) into v_n from public.content_items c where c.org_id = v_a and c.title = 'The hook' and public.post_caption(c) = E'The hook\n\nThe body';
  perform isolation_test.record('publish_approval', 'post_caption', 'postgres', 'a Studio post keeps its opening line in the text', v_n = 1, 'rows=' || v_n);

  -- one-person workspace: self-approval only while nobody else can approve --------------------------------------
  insert into public.organizations (name, slug, created_by) values ('C19 solo', 'iso-c19', v_owner) returning id into v_org2;
  insert into public.memberships (org_id, user_id, role) values (v_org2, v_owner, 'owner'), (v_org2, v_editor, 'editor');
  insert into public.brands (org_id, name) values (v_org2, 'C19 brand') returning id into v_brand2;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_org2, v_brand2, 'fake', 'c19-solo', 'linkedin', 'Solo') returning id into v_acct_solo;
  v_n := isolation_test.count_as('a_owner', format('select public.can_self_approve(%L)::int', v_org2));
  perform isolation_test.record('publish_approval', 'can_self_approve', 'a_owner', 'the only approver may approve their own post', v_n = 1, 'value=' || v_n);
  v_n := isolation_test.count_as('c_user', format('select public.can_self_approve(%L)::int', v_org2));
  perform isolation_test.record('publish_approval', 'can_self_approve', 'c_user', 'someone who cannot approve at all still cannot', v_n = 0, 'value=' || v_n);
  v_n := isolation_test.count_as('b_owner', format('select public.can_self_approve(%L)::int', v_org2));
  perform isolation_test.record('publish_approval', 'can_self_approve', 'b_owner', 'an outsider gets no', v_n = 0, 'value=' || v_n);
  perform isolation_test.try('a_owner', format('select public.create_manual_content(%L, ''solo words'')', v_brand2));
  select id into v_solo from public.content_items where org_id = v_org2;
  perform isolation_test.try('a_owner', format('select public.submit_for_review(%L, %L)', v_solo, v_owner));
  select * into res from isolation_test.try('a_owner', format('select public.decide_review(%L, ''approve'')', v_solo));
  select status into v_status from public.content_items where id = v_solo;
  perform isolation_test.record('publish_approval', 'decide_review', 'a_owner', 'a one-person workspace can approve and move on', res.state is null and v_status = 'approved', coalesce(res.msg, 'status=' || coalesce(v_status, '-')));
  select count(*) into v_n from public.content_activity where content_item_id = v_solo and kind = 'approved' and note like '%own post%';
  perform isolation_test.record('publish_approval', 'content_activity', 'postgres', 'and the history says they approved their own post', v_n = 1, 'entries=' || v_n);
  select * into res from isolation_test.try('a_owner', format(
    'insert into public.scheduled_posts (org_id, brand_id, social_account_id, content_item_id, status, scheduled_for) values (%L, %L, %L, %L, ''scheduled'', %s)',
    v_org2, v_brand2, v_acct_solo, v_solo, v_at));
  perform isolation_test.record('publish_approval', 'scheduled_posts', 'a_owner', 'and can then schedule it', res.state is null, coalesce(res.msg, ''));
  insert into public.memberships (org_id, user_id, role) values (v_org2, v_admin, 'admin');
  perform isolation_test.try('a_owner', format('select public.create_manual_content(%L, ''second solo words'')', v_brand2));
  select id into v_solo from public.content_items where org_id = v_org2 and body = 'second solo words';
  perform isolation_test.try('a_owner', format('select public.submit_for_review(%L)', v_solo));
  select * into res from isolation_test.try('a_owner', format('select public.decide_review(%L, ''approve'')', v_solo));
  perform isolation_test.record('publish_approval', 'decide_review', 'a_owner', 'once a second approver joins, self-approval ends', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('publish_approval', 'private.publish_block_reason', 'authenticated', 'cannot execute',
    not has_function_privilege('authenticated', 'private.publish_block_reason(uuid, uuid, uuid)', 'execute'));
  select * into res from isolation_test.try('postgres', format('delete from public.organizations where id = %L', v_org2));
  perform isolation_test.record('publish_approval', 'organizations', 'postgres', 'closing an account with scheduled posts still works', res.state is null, coalesce(res.msg, ''));
end;
$$;

-- C20. People hear how their post ended -------------------------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a');
  v_acct uuid := isolation_test.id('acct_a');
  v_owner uuid := isolation_test.id('a_owner');
  v_admin uuid := isolation_test.id('a_admin');
  v_editor uuid := isolation_test.id('c_user');
  v_reviewer uuid := isolation_test.id('d_user');
  v_viewer uuid := isolation_test.id('a_viewer');
  res record; v_n int; v_who text; v_title text; v_body text; v_mail text; v_before_b int;
  i1 uuid; p uuid; v_link text;
begin
  select count(*) into v_before_b from public.notifications where org_id = v_b;

  -- written and sent for review by the editor, scheduled by the admin
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by)
    values (v_a, v_brand, 'caption', 'ready', 'C20 launch post', 'words', v_editor) returning id into i1;
  perform isolation_test.try('c_user', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i1));
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, content_item_id, status, created_by)
    values (v_a, v_brand, v_acct, i1, 'publishing', v_admin) returning id into p;
  v_link := '/publishing?post=' || p;
  select count(*) into v_n from public.notifications where link = v_link;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'nothing is announced while a post is still being sent', v_n = 0, 'rows=' || v_n);

  update public.scheduled_posts set status = 'published', provider_post_id = 'c20-1', published_at = now() where id = p;
  select string_agg(user_id::text, ',' order by user_id::text) into v_who from public.notifications where link = v_link and type = 'post_published' and org_id = v_a;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'published: the person who scheduled it and the person who sent it for review are told, once each',
    v_who = (select string_agg(u::text, ',' order by u::text) from unnest(array[v_admin, v_editor]) u), coalesce(v_who, '-'));
  select title, body, email_state into v_title, v_body, v_mail from public.notifications where link = v_link and user_id = v_admin;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'it names the post and the channel',
    v_title = 'Published: C20 launch post' and v_body like '%Org A IG%', coalesce(v_title, '-') || ' | ' || coalesce(v_body, '-'));
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'and queues the email', v_mail = 'pending', coalesce(v_mail, '-'));
  update public.scheduled_posts set post_url = 'https://example.test/p' where id = p;
  select count(*) into v_n from public.notifications where link = v_link;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'a later change to a published post announces nothing', v_n = 2, 'rows=' || v_n);

  -- a retry is not a failure; the final failure is, with the reason
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, content_item_id, status, created_by)
    values (v_a, v_brand, v_acct, i1, 'publishing', v_editor) returning id into p;
  v_link := '/publishing?post=' || p;
  update public.scheduled_posts set status = 'scheduled', scheduled_for = now() + interval '1 minute', last_error_code = 'RATE_LIMITED', last_error_message = 'Busy' where id = p;
  select count(*) into v_n from public.notifications where link = v_link;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'a post that will be retried announces nothing', v_n = 0, 'rows=' || v_n);
  update public.scheduled_posts set status = 'publishing' where id = p;
  update public.scheduled_posts set status = 'failed', last_error_code = 'PLATFORM_REJECTED', last_error_message = 'The channel refused this text.' where id = p;
  select count(*), max(title), max(body) into v_n, v_title, v_body from public.notifications where link = v_link and type = 'post_failed' and user_id = v_editor;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'failed: one notice, even when the same person scheduled and submitted it', v_n = 1, 'rows=' || v_n);
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'saying which post and why',
    v_title = 'Not published: C20 launch post' and v_body like '%The channel refused this text.%', coalesce(v_title, '-') || ' | ' || coalesce(v_body, '-'));
  select count(*) into v_n from public.notifications where link = v_link and user_id in (v_owner, v_reviewer, v_viewer);
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'people with no part in it are not told', v_n = 0, 'rows=' || v_n);

  -- the engine refusing an unapproved post is a failure too
  update public.organizations set plan_id = 'starter' where id = v_a;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for, created_by)
    values (v_a, v_brand, v_acct, 'C20 typed words that nobody approved', 'scheduled', now() - interval '1 minute', v_admin) returning id into p;
  update public.organizations set plan_id = 'trial' where id = v_a;
  perform public.claim_due_posts(100);
  select count(*), max(title) into v_n, v_title from public.notifications where link = '/publishing?post=' || p and type = 'post_failed' and user_id = v_admin;
  perform isolation_test.record('post_notices', 'claim_due_posts', 'postgres', 'a post refused when it falls due is announced, named by its text',
    v_n = 1 and v_title = 'Not published: C20 typed words that nobody approved', 'rows=' || v_n || ' ' || coalesce(v_title, '-'));

  -- the person's choice is honoured
  insert into public.notification_prefs (org_id, user_id, type, in_app, email) values (v_a, v_admin, 'post_published', false, false);
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, content_item_id, status, created_by)
    values (v_a, v_brand, v_acct, i1, 'publishing', v_admin) returning id into p;
  update public.scheduled_posts set status = 'published', provider_post_id = 'c20-2', published_at = now() where id = p;
  select count(*) filter (where user_id = v_admin), count(*) filter (where user_id <> v_admin) into v_n, v_before_b from public.notifications where link = '/publishing?post=' || p;
  perform isolation_test.record('post_notices', 'notification_prefs', 'postgres', 'someone who switched it off hears nothing, others still do', v_n = 0 and v_before_b = 1, 'off=' || v_n || ' others=' || v_before_b);
  delete from public.notification_prefs where org_id = v_a and user_id = v_admin and type = 'post_published';

  -- a failure always reaches someone; a success with nobody to tell is quiet
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, created_by)
    values (v_a, v_brand, v_acct, 'orphan', 'publishing', null) returning id into p;
  update public.scheduled_posts set status = 'failed', last_error_code = 'UNKNOWN', last_error_message = 'x' where id = p;
  select string_agg(user_id::text, ',' order by user_id::text) into v_who from public.notifications where link = '/publishing?post=' || p;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'a failed post with no one behind it goes to owners and admins',
    v_who = (select string_agg(m.user_id::text, ',' order by m.user_id::text) from public.memberships m where m.org_id = v_a and m.status = 'active' and m.role in ('owner', 'admin')), coalesce(v_who, '-'));
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, created_by)
    values (v_a, v_brand, v_acct, 'orphan 2', 'publishing', isolation_test.id('b_owner')) returning id into p;
  update public.scheduled_posts set status = 'published', provider_post_id = 'c20-3', published_at = now() where id = p;
  select count(*) into v_n from public.notifications where link = '/publishing?post=' || p;
  perform isolation_test.record('post_notices', 'notifications', 'postgres', 'someone outside the workspace is never told', v_n = 0, 'rows=' || v_n);

  -- other workspaces
  v_n := isolation_test.count_as('b_owner', format('select count(*) from public.notifications where org_id = %L and type in (''post_published'', ''post_failed'')', v_a));
  perform isolation_test.record('post_notices', 'notifications', 'b_owner', 'another workspace cannot read these notices', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_admin', format('select count(*) from public.notifications where org_id = %L and type = ''post_failed''', v_a));
  perform isolation_test.record('post_notices', 'notifications', 'a_admin', 'positive control: the person reads their own', v_n >= 1, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_admin', format('select count(*) from public.notifications where org_id = %L and user_id <> %L', v_a, v_admin));
  perform isolation_test.record('post_notices', 'notifications', 'a_admin', 'and never a teammate''s', v_n = 0, 'rows=' || v_n);
  select * into res from isolation_test.try('postgres', 'select ''private.notify_post_outcome''::regproc');
  perform isolation_test.record('post_notices', 'private.notify_post_outcome', 'authenticated', 'exists and cannot be called directly',
    res.state is null and not has_function_privilege('authenticated', 'private.notify_post_outcome()', 'execute'), coalesce(res.msg, ''));
end;
$$;

-- C21. Post analytics: plan history window, server-only writes, claimed syncs, limited refresh -----------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a');
  v_viewer uuid := isolation_test.id('a_viewer');
  res record; v_n int; v_status text; v_err text; v_next timestamptz; v_synced timestamptz; v_started timestamptz;
  v_x uuid; v_idle uuid; v_bad uuid; v_brand2 uuid; v_plan text;
  p_new uuid; p_old uuid; p_ancient uuid; p_draft uuid;
  v_ins text; v_count text;
begin
  select string_agg(plan_id || '=' || value, ',' order by plan_id) into v_status from public.plan_limits where key = 'history_days';
  perform isolation_test.record('analytics', 'plan_limits', 'postgres', 'every plan has its history window',
    v_status = 'agency=730,enterprise=-1,free=90,pro=365,starter=90,trial=365', coalesce(v_status, '-'));

  -- the sections above filled the trial channel allowance
  select plan_id into v_plan from public.organizations where id = v_a;
  update public.organizations set plan_id = 'enterprise' where id = v_a;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_a, v_brand, 'fake', 'c21-x', 'linkedin', 'C21 channel') returning id into v_x;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_a, v_brand, 'fake', 'c21-idle', 'x', 'C21 nothing sent') returning id into v_idle;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name, status)
    values (v_a, v_brand, 'fake', 'c21-bad', 'facebook', 'C21 needs reconnect', 'needs_reconnect') returning id into v_bad;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_x, 'c21 new', 'published', 'c21-new', now() - interval '1 day') returning id into p_new;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_x, 'c21 old', 'published', 'c21-old', now() - interval '200 days') returning id into p_old;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_x, 'c21 ancient', 'published', 'c21-ancient', now() - interval '900 days') returning id into p_ancient;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status)
    values (v_a, v_brand, v_x, 'c21 draft', 'draft') returning id into p_draft;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_bad, 'c21 sent before the login broke', 'published', 'c21-bad', now());
  update public.organizations set plan_id = v_plan where id = v_a;

  v_ins := 'insert into public.post_analytics (org_id, brand_id, social_account_id, scheduled_post_id, provider_post_id, platform, published_at) values (%L, %L, %L, %L, %L, ''linkedin'', %L)';
  select * into res from isolation_test.try('postgres', format(v_ins, v_b, isolation_test.id('brand_b'), v_x, p_new, 'c21-cross', now()));
  perform isolation_test.record('analytics', 'post_analytics', 'postgres', 'numbers cannot be filed under another workspace', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format(v_ins, v_a, v_brand, v_x, p_draft, 'c21-draft', now()));
  perform isolation_test.record('analytics', 'post_analytics', 'postgres', 'only a published post can have numbers', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  insert into public.post_analytics (org_id, brand_id, social_account_id, scheduled_post_id, provider_post_id, platform, published_at, likes, engagement)
    select v_a, v_brand, v_x, p.id, p.provider_post_id, 'linkedin', p.published_at, 5, 5 from public.scheduled_posts p where p.id in (p_new, p_old, p_ancient);
  select * into res from isolation_test.try('postgres', format(v_ins, v_a, v_brand, v_x, p_new, 'c21-new', now()));
  perform isolation_test.record('analytics', 'post_analytics', 'postgres', 'one row per provider post in a workspace', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));

  v_count := format('select count(*)::int from public.post_analytics where social_account_id = %L', v_x);
  v_n := isolation_test.count_as('a_viewer', v_count);
  perform isolation_test.record('analytics', 'post_analytics', 'a_viewer', 'a one-year plan shows one year', v_n = 2, 'rows=' || v_n);
  update public.organizations set plan_id = 'starter' where id = v_a;
  v_n := isolation_test.count_as('a_owner', v_count);
  perform isolation_test.record('analytics', 'post_analytics', 'a_owner', 'Starter shows 90 days, even to the owner', v_n = 1, 'rows=' || v_n);
  update public.organizations set plan_id = 'enterprise' where id = v_a;
  v_n := isolation_test.count_as('a_owner', v_count);
  perform isolation_test.record('analytics', 'post_analytics', 'a_owner', 'unlimited history shows everything', v_n = 3, 'rows=' || v_n);
  update public.organizations set plan_id = v_plan where id = v_a;

  insert into public.feature_access (org_id, user_id, feature, level) values (v_a, v_viewer, 'analytics', 'none');
  v_n := isolation_test.count_as('a_viewer', v_count);
  perform isolation_test.record('analytics', 'post_analytics', 'a_viewer', 'a member with no analytics access sees no numbers', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', format('select count(*)::int from public.analytics_sync_state where org_id = %L', v_a));
  perform isolation_test.record('analytics', 'analytics_sync_state', 'a_viewer', 'nor the sync status', v_n = 0, 'rows=' || v_n);
  delete from public.feature_access where org_id = v_a and user_id = v_viewer and feature = 'analytics';

  select * into res from isolation_test.try('a_owner', format('update public.post_analytics set likes = 1000000 where social_account_id = %L', v_x));
  perform isolation_test.record('analytics', 'post_analytics', 'a_owner', 'nobody can write numbers from a browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_owner', 'select * from public.claim_due_analytics(10)');
  perform isolation_test.record('analytics', 'claim_due_analytics', 'a_owner', 'server only', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.finish_analytics_sync(%L, true, 1, null)', v_x));
  perform isolation_test.record('analytics', 'finish_analytics_sync', 'a_owner', 'server only', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- claiming
  update public.analytics_sync_state set next_sync_at = now() + interval '1 day';
  select count(*) into v_n from public.claim_due_analytics(100) c where c.social_account_id = v_x and c.org_id = v_a;
  perform isolation_test.record('analytics', 'claim_due_analytics', 'postgres', 'a channel with a sent post is claimed', v_n = 1, 'rows=' || v_n);
  select count(*) into v_n from public.analytics_sync_state where social_account_id in (v_idle, v_bad);
  perform isolation_test.record('analytics', 'claim_due_analytics', 'postgres', 'not one with nothing sent, or one that needs reconnecting', v_n = 0, 'rows=' || v_n);
  select count(*) into v_n from public.claim_due_analytics(100) c where c.social_account_id = v_x;
  perform isolation_test.record('analytics', 'claim_due_analytics', 'postgres', 'never claimed twice while running', v_n = 0, 'rows=' || v_n);

  perform public.finish_analytics_sync(v_x, true, 3, null);
  select status, next_sync_at, last_synced_at into v_status, v_next, v_synced from public.analytics_sync_state where social_account_id = v_x;
  perform isolation_test.record('analytics', 'finish_analytics_sync', 'postgres', 'success is recorded and the next one is 12 hours on',
    v_status = 'ok' and v_synced is not null and v_next between now() + interval '11 hours' and now() + interval '13 hours', coalesce(v_status, '-') || ' ' || coalesce(v_next::text, '-'));
  perform public.finish_analytics_sync(v_x, false, 0, 'late and wrong');
  select status into v_status from public.analytics_sync_state where social_account_id = v_x;
  perform isolation_test.record('analytics', 'finish_analytics_sync', 'postgres', 'only a running sync can be finished', v_status = 'ok', coalesce(v_status, '-'));

  update public.analytics_sync_state set next_sync_at = now() where social_account_id = v_x;
  perform public.claim_due_analytics(100);
  update public.analytics_sync_state set last_synced_at = now() - interval '5 days' where social_account_id = v_x;
  perform public.finish_analytics_sync(v_x, false, 0, 'The publishing service is not responding.');
  select status, next_sync_at, last_synced_at, last_error into v_status, v_next, v_synced, v_err from public.analytics_sync_state where social_account_id = v_x;
  perform isolation_test.record('analytics', 'finish_analytics_sync', 'postgres', 'failure keeps the reason, the last good time, and retries in an hour',
    v_status = 'failed' and v_err like '%not responding%' and v_synced < now() - interval '4 days' and v_next between now() + interval '50 minutes' and now() + interval '70 minutes',
    coalesce(v_status, '-') || ' ' || coalesce(v_err, '-'));

  update public.analytics_sync_state set status = 'running', last_started_at = now() - interval '11 minutes', next_sync_at = now() + interval '1 day' where social_account_id = v_x;
  perform public.claim_due_analytics(100);
  select status, last_started_at, last_error into v_status, v_started, v_err from public.analytics_sync_state where social_account_id = v_x;
  perform isolation_test.record('analytics', 'claim_due_analytics', 'postgres', 'a sync that died is taken up again, with the reason kept until it succeeds',
    v_status = 'running' and v_started > now() - interval '1 minute' and v_err like '%stopped%', coalesce(v_status, '-') || ' ' || coalesce(v_err, '-'));
  perform public.finish_analytics_sync(v_x, true, 3, null);

  update public.organizations set status = 'suspended' where id = v_a;
  update public.analytics_sync_state set next_sync_at = now() where social_account_id = v_x;
  select count(*) into v_n from public.claim_due_analytics(100) c where c.org_id = v_a;
  perform isolation_test.record('analytics', 'claim_due_analytics', 'postgres', 'a suspended workspace is not synced', v_n = 0, 'rows=' || v_n);
  update public.organizations set status = 'active' where id = v_a;
  update public.analytics_sync_state set next_sync_at = now() + interval '1 day', requested_at = null where org_id = v_a;

  -- Refresh now
  v_ins := format('select public.request_analytics_refresh(%L)', v_brand);
  select * into res from isolation_test.try('b_owner', v_ins);
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'b_owner', 'not for another workspace''s brand', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('anon', v_ins);
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'anon', 'execute', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', v_ins);
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'a_viewer', 'viewing is not enough to refresh', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.analytics_sync_state where org_id = v_a and requested_at is not null;
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'postgres', 'refused requests change nothing', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_owner', v_ins);
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'a_owner', 'positive control: the channels are queued', v_n >= 1, 'queued=' || v_n);
  select count(*) into v_n from public.analytics_sync_state where social_account_id = v_x and requested_at is not null and next_sync_at <= now();
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'postgres', 'and become due at once', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('a_owner', v_ins);
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'a_owner', 'not again straight away', res.state = 'P0001' and res.msg like '%recently%', coalesce(res.msg, 'ACCEPTED'));
  update public.analytics_sync_state set requested_at = now() - interval '16 minutes' where org_id = v_a;
  v_n := isolation_test.count_as('a_owner', v_ins);
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'a_owner', 'allowed again after 15 minutes', v_n >= 1, 'queued=' || v_n);
  insert into public.brands (org_id, name) values (v_a, 'C21 empty brand') returning id into v_brand2;
  select * into res from isolation_test.try('a_owner', format('select public.request_analytics_refresh(%L)', v_brand2));
  perform isolation_test.record('analytics', 'request_analytics_refresh', 'a_owner', 'says so when there is nothing to refresh', res.state = 'P0001' and res.msg like '%nothing to refresh%', coalesce(res.msg, 'ACCEPTED'));
  delete from public.brands where id = v_brand2;
end;
$$;

-- C22. Comment automations and leads: one message per comment, server-only writes, claimed sends --------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a');
  v_viewer uuid := isolation_test.id('a_viewer');
  res record; v_n int; v_status text; v_err text; v_plan text; v_row record;
  v_ig uuid; v_li uuid; p1 uuid; p2 uuid; p3 uuid; p_li uuid; p_draft uuid;
  v_auto uuid; v_auto2 uuid; v_lead uuid; v_lead2 uuid; v_lead3 uuid; v_old uuid; v_dup uuid;
  v_ins text; v_rec text;
begin
  select plan_id into v_plan from public.organizations where id = v_a;
  update public.organizations set plan_id = 'enterprise' where id = v_a;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_a, v_brand, 'fake', 'c22-ig', 'instagram', 'C22 Instagram') returning id into v_ig;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_a, v_brand, 'fake', 'c22-li', 'linkedin', 'C22 LinkedIn') returning id into v_li;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_ig, 'c22 one', 'published', 'c22-p1', now()) returning id into p1;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_ig, 'c22 two', 'published', 'c22-p2', now()) returning id into p2;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_ig, 'c22 three', 'published', 'c22-p3', now()) returning id into p3;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_li, 'c22 linkedin', 'published', 'c22-li', now()) returning id into p_li;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status)
    values (v_a, v_brand, v_ig, 'c22 draft', 'draft') returning id into p_draft;
  -- the fixture automation must not count towards the limits below
  update public.comment_automations set enabled = false where org_id = v_a;
  update public.organizations set plan_id = v_plan where id = v_a;

  -- who may make one, and on what
  v_ins := 'insert into public.comment_automations (org_id, scheduled_post_id, keywords, message) values (%L, %L, array[''guide''], ''Here it is'')';
  select * into res from isolation_test.try('a_viewer', format(v_ins, v_a, p1));
  perform isolation_test.record('automations', 'comment_automations', 'a_viewer', 'viewing is not enough to create one', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format(v_ins, v_a, p1));
  perform isolation_test.record('automations', 'comment_automations', 'b_owner', 'not in another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format(v_ins, v_b, p1));
  perform isolation_test.record('automations', 'comment_automations', 'b_owner', 'not on another workspace''s post', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format(v_ins, v_a, p_draft));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'only a published post', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format(v_ins, v_a, p_li));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'Instagram posts only', res.state = 'P0001' and res.msg like '%Instagram%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('insert into public.comment_automations (org_id, scheduled_post_id, keywords, message) values (%L, %L, array[]::text[], ''x'')', v_a, p1));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'needs a keyword', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('insert into public.comment_automations (org_id, scheduled_post_id, keywords, message) values (%L, %L, array[''  ''], ''x'')', v_a, p1));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'a blank keyword is not a keyword', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('insert into public.comment_automations (org_id, scheduled_post_id, keywords, message, link_url) values (%L, %L, array[''guide''], ''x'', ''http://insecure.example'')', v_a, p1));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'links must be https', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('a_owner', format(v_ins, v_a, p1));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'positive control: the owner creates one', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'ok'));
  select * into v_row from public.comment_automations where scheduled_post_id = p1;
  v_auto := v_row.id;
  perform isolation_test.record('automations', 'comment_automations', 'postgres', 'brand, channel, post id and author are filled by the database',
    v_row.brand_id = v_brand and v_row.social_account_id = v_ig and v_row.provider_post_id = 'c22-p1' and v_row.created_by = isolation_test.id('a_owner') and v_row.enabled,
    coalesce(v_row.provider_post_id, '-'));
  select * into res from isolation_test.try('a_owner', format(v_ins, v_a, p1));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'one per post', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('update public.comment_automations set paused_reason = null, sync_error = ''x'' where id = %L', v_auto));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'engine columns are server owned', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('update public.comment_automations set org_id = %L where id = %L', v_b, v_auto));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'cannot be moved to another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('update public.comment_automations set keywords = array[''guide'', ''link''] where id = %L', v_auto));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'positive control: keywords can be changed', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'ok'));

  -- plan limit counts the ones switched on
  update public.organizations set plan_id = 'starter' where id = v_a;
  select * into res from isolation_test.try('a_owner', format(v_ins, v_a, p2));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'Starter allows one switched on', res.state = 'P0001' and res.msg like '%Plan limit%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('insert into public.comment_automations (org_id, scheduled_post_id, keywords, message, enabled) values (%L, %L, array[''guide''], ''x'', false)', v_a, p2));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'a switched-off one can be saved', res.state is null, coalesce(res.msg, 'ok'));
  select id into v_auto2 from public.comment_automations where scheduled_post_id = p2;
  select * into res from isolation_test.try('a_owner', format('update public.comment_automations set enabled = true where id = %L', v_auto2));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'but not switched on over the limit', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('update public.comment_automations set message = ''Edited'' where id = %L', v_auto));
  perform isolation_test.record('automations', 'comment_automations', 'a_owner', 'editing the one that is on still works', res.state is null and res.rows_affected = 1, coalesce(res.msg, 'ok'));
  update public.organizations set plan_id = v_plan where id = v_a;

  -- one message per comment
  v_rec := 'select public.record_comment(%L, %L, ''person-1'', ''priya'', ''guide please'', ''guide'', now())';
  select * into res from isolation_test.try('a_owner', format(v_rec, v_auto, 'c22-c0'));
  perform isolation_test.record('automations', 'record_comment', 'a_owner', 'server only', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  v_lead := public.record_comment(v_auto, 'c22-c1', 'person-1', 'priya', 'guide please', 'guide', now());
  select dm_status into v_status from public.leads where id = v_lead;
  perform isolation_test.record('automations', 'record_comment', 'postgres', 'a matching comment becomes a pending lead', v_status = 'pending', coalesce(v_status, '-'));
  v_dup := public.record_comment(v_auto, 'c22-c1', 'person-1', 'priya', 'guide please', 'guide', now());
  select count(*) into v_n from public.leads where org_id = v_a and provider_comment_id = 'c22-c1';
  perform isolation_test.record('automations', 'record_comment', 'postgres', 'the same comment again does nothing', v_dup is null and v_n = 1, 'rows=' || v_n);
  v_lead2 := public.record_comment(v_auto, 'c22-c2', 'person-2', 'alex', 'link!', 'link', now());
  delete from public.leads where id = v_lead2;
  v_dup := public.record_comment(v_auto, 'c22-c2', 'person-2', 'alex', 'link!', 'link', now());
  perform isolation_test.record('automations', 'record_comment', 'postgres', 'a deleted lead is not messaged again', v_dup is null, coalesce(v_dup::text, 'null'));
  v_old := public.record_comment(v_auto, 'c22-c3', 'person-3', 'sam', 'guide', 'guide', now() - interval '8 days');
  select dm_status into v_status from public.leads where id = v_old;
  perform isolation_test.record('automations', 'record_comment', 'postgres', 'a comment older than 7 days is already expired', v_status = 'expired', coalesce(v_status, '-'));
  v_dup := public.record_comment(v_auto2, 'c22-c4', 'person-4', 'kim', 'guide', 'guide', now());
  select count(*) into v_n from public.automation_events where org_id = v_a and provider_comment_id = 'c22-c4';
  perform isolation_test.record('automations', 'record_comment', 'postgres', 'a switched-off automation records nothing', v_dup is null and v_n = 0, 'events=' || v_n);

  -- who sees leads
  v_n := isolation_test.count_as('a_viewer', format('select count(*)::int from public.leads where social_account_id = %L', v_ig));
  perform isolation_test.record('automations', 'leads', 'a_viewer', 'a member with view access sees leads', v_n = 2, 'rows=' || v_n);
  insert into public.feature_access (org_id, user_id, feature, level) values (v_a, v_viewer, 'leads', 'none');
  v_n := isolation_test.count_as('a_viewer', format('select count(*)::int from public.leads where org_id = %L', v_a))
       + isolation_test.count_as('a_viewer', format('select count(*)::int from public.comment_automations where org_id = %L', v_a))
       + isolation_test.count_as('a_viewer', format('select count(*)::int from public.automation_events where org_id = %L', v_a));
  perform isolation_test.record('automations', 'leads', 'a_viewer', 'without leads access: no leads, automations or events', v_n = 0, 'rows=' || v_n);
  delete from public.feature_access where org_id = v_a and user_id = v_viewer and feature = 'leads';
  select * into res from isolation_test.try('a_owner', format('update public.leads set dm_status = ''sent'' where id = %L', v_lead));
  perform isolation_test.record('automations', 'leads', 'a_owner', 'nobody can mark a message sent from a browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED rows=' || res.rows_affected));
  select * into res from isolation_test.try('a_owner', 'select * from public.claim_pending_leads(10)');
  perform isolation_test.record('automations', 'claim_pending_leads', 'a_owner', 'server only', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.finish_lead(%L, ''sent'', ''m'', null, null)', v_lead));
  perform isolation_test.record('automations', 'finish_lead', 'a_owner', 'server only', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- sending
  select count(*) into v_n from public.claim_pending_leads(100) c where c.lead_id = v_lead and c.org_id = v_a;
  select dm_status into v_status from public.leads where id = v_lead;
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'a pending lead is claimed for sending', v_n = 1 and v_status = 'sending', coalesce(v_status, '-'));
  select count(*) into v_n from public.claim_pending_leads(100) c where c.lead_id in (v_lead, v_old);
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'not twice, and never an expired one', v_n = 0, 'rows=' || v_n);
  perform public.finish_lead(v_lead, 'retry', null, 'The service is not responding.', 600);
  select dm_status, attempts, next_attempt_at, dm_sent_at into v_row from public.leads where id = v_lead;
  select count(*) into v_n from public.claim_pending_leads(100) c where c.lead_id = v_lead;
  perform isolation_test.record('automations', 'finish_lead', 'postgres', 'a retry waits before it is tried again',
    v_row.dm_status = 'pending' and v_row.attempts = 1 and v_row.next_attempt_at > now() + interval '9 minutes' and v_row.dm_sent_at is null and v_n = 0, v_row.dm_status);
  update public.leads set next_attempt_at = now() where id = v_lead;
  perform public.claim_pending_leads(100);
  perform public.finish_lead(v_lead, 'retry', null, 'Still down.', 0);
  update public.leads set next_attempt_at = now() where id = v_lead;
  perform public.claim_pending_leads(100);
  perform public.finish_lead(v_lead, 'retry', null, 'Still down.', 0);
  select dm_status, attempts, dm_error, dm_sent_at into v_row from public.leads where id = v_lead;
  perform isolation_test.record('automations', 'finish_lead', 'postgres', 'the third failed try is final, with the reason',
    v_row.dm_status = 'failed' and v_row.attempts = 3 and v_row.dm_error = 'Still down.' and v_row.dm_sent_at is null, v_row.dm_status || ' ' || v_row.attempts);

  -- retry by a person
  v_ins := format('select public.retry_lead(%L)', v_lead);
  select * into res from isolation_test.try('a_viewer', v_ins);
  perform isolation_test.record('automations', 'retry_lead', 'a_viewer', 'viewing is not enough to retry', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', v_ins);
  perform isolation_test.record('automations', 'retry_lead', 'b_owner', 'not another workspace''s lead', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('anon', v_ins);
  perform isolation_test.record('automations', 'retry_lead', 'anon', 'execute', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', v_ins);
  select dm_status, attempts, dm_error into v_row from public.leads where id = v_lead;
  perform isolation_test.record('automations', 'retry_lead', 'a_owner', 'positive control: failed goes back to pending',
    res.state is null and v_row.dm_status = 'pending' and v_row.attempts = 0 and v_row.dm_error is null, coalesce(res.msg, v_row.dm_status));
  perform public.claim_pending_leads(100);
  perform public.finish_lead(v_lead, 'sent', 'msg-1', null, null);
  perform public.finish_lead(v_lead, 'failed', null, 'late and wrong', null);
  select dm_status, dm_sent_at, dm_message_id, dm_error into v_row from public.leads where id = v_lead;
  perform isolation_test.record('automations', 'finish_lead', 'postgres', 'sent is recorded once and cannot be overwritten',
    v_row.dm_status = 'sent' and v_row.dm_sent_at is not null and v_row.dm_message_id = 'msg-1' and v_row.dm_error is null, v_row.dm_status);
  select * into res from isolation_test.try('a_owner', v_ins);
  perform isolation_test.record('automations', 'retry_lead', 'a_owner', 'a sent message cannot be sent again', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.leads set dm_status = 'failed', commented_at = now() - interval '8 days' where id = v_old;
  select * into res from isolation_test.try('a_owner', format('select public.retry_lead(%L)', v_old));
  perform isolation_test.record('automations', 'retry_lead', 'a_owner', 'not after 7 days', res.state = 'P0001' and res.msg like '%7 days%', coalesce(res.msg, 'ACCEPTED'));

  -- a send that died, an old pending one, and old personal data
  v_lead3 := public.record_comment(v_auto, 'c22-c5', 'person-5', 'lee', 'guide', 'guide', now());
  update public.leads set dm_status = 'sending', claimed_at = now() - interval '11 minutes' where id = v_lead3;
  perform public.claim_pending_leads(100);
  select dm_status, dm_error into v_row from public.leads where id = v_lead3;
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'a send that died is failed, not sent again by itself',
    v_row.dm_status = 'failed' and v_row.dm_error like '%could not confirm%', v_row.dm_status || ' ' || coalesce(v_row.dm_error, '-'));
  update public.leads set dm_status = 'pending', commented_at = now() - interval '8 days' where id = v_lead3;
  perform public.claim_pending_leads(100);
  select dm_status into v_status from public.leads where id = v_lead3;
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'a pending lead past 7 days expires', v_status = 'expired', coalesce(v_status, '-'));
  update public.leads set created_at = now() - interval '13 months' where id = v_lead3;
  perform public.claim_pending_leads(100);
  select count(*) into v_n from public.leads where id = v_lead3;
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'leads are deleted after 12 months', v_n = 0, 'rows=' || v_n);

  -- a broken channel pauses, tells people, and nothing is sent
  v_lead2 := public.record_comment(v_auto, 'c22-c6', 'person-6', 'noor', 'guide', 'guide', now());
  select count(*) into v_n from public.notifications where org_id = v_a and type = 'channel_needs_reconnect' and user_id = isolation_test.id('a_owner');
  update public.social_accounts set status = 'needs_reconnect' where id = v_ig;
  select paused_reason into v_status from public.comment_automations where id = v_auto;
  perform isolation_test.record('automations', 'comment_automations', 'postgres', 'a channel that needs reconnecting pauses its automations', v_status like '%Reconnect%', coalesce(v_status, '-'));
  select count(*) - v_n into v_n from public.notifications where org_id = v_a and type = 'channel_needs_reconnect' and link = '/settings/channels' and user_id = isolation_test.id('a_owner');
  perform isolation_test.record('automations', 'notifications', 'postgres', 'and the owner is told', v_n = 1, 'rows=' || v_n);
  select count(*) into v_n from public.claim_pending_leads(100) c where c.lead_id = v_lead2;
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'nothing is sent while paused', v_n = 0, 'rows=' || v_n);
  update public.social_accounts set status = 'active' where id = v_ig;
  select paused_reason into v_status from public.comment_automations where id = v_auto;
  perform isolation_test.record('automations', 'comment_automations', 'postgres', 'reconnecting resumes them', v_status is null, coalesce(v_status, 'null'));
  update public.organizations set status = 'suspended' where id = v_a;
  select count(*) into v_n from public.claim_pending_leads(100) c where c.org_id = v_a;
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'a suspended workspace sends nothing', v_n = 0, 'rows=' || v_n);
  update public.organizations set status = 'active' where id = v_a;
  update public.comment_automations set enabled = false where id = v_auto;
  select count(*) into v_n from public.claim_pending_leads(100) c where c.lead_id = v_lead2;
  perform isolation_test.record('automations', 'claim_pending_leads', 'postgres', 'nor an automation that was switched off', v_n = 0, 'rows=' || v_n);
  update public.comment_automations set enabled = true where id = v_auto;

  -- Sync comments now
  v_ins := format('select public.request_comment_sync(%L)', v_brand);
  select * into res from isolation_test.try('a_viewer', v_ins);
  perform isolation_test.record('automations', 'request_comment_sync', 'a_viewer', 'viewing is not enough to sync', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', v_ins);
  perform isolation_test.record('automations', 'request_comment_sync', 'b_owner', 'not another workspace''s brand', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  v_n := isolation_test.count_as('a_owner', v_ins);
  perform isolation_test.record('automations', 'request_comment_sync', 'a_owner', 'positive control: the one that is on is queued', v_n = 1, 'queued=' || v_n);
  select * into res from isolation_test.try('a_owner', v_ins);
  perform isolation_test.record('automations', 'request_comment_sync', 'a_owner', 'not again straight away', res.state = 'P0001' and res.msg like '%recently%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', 'select * from public.claim_comment_syncs(10)');
  perform isolation_test.record('automations', 'claim_comment_syncs', 'a_owner', 'server only', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select count(*) into v_n from public.claim_comment_syncs(100) c where c.automation_id = v_auto and c.org_id = v_a;
  perform isolation_test.record('automations', 'claim_comment_syncs', 'postgres', 'a requested sync is claimed', v_n = 1, 'rows=' || v_n);
  select count(*) into v_n from public.claim_comment_syncs(100) c where c.automation_id = v_auto;
  perform isolation_test.record('automations', 'claim_comment_syncs', 'postgres', 'once', v_n = 0, 'rows=' || v_n);
  perform public.finish_comment_sync(v_auto, 'The publishing service is not responding.');
  select synced_at, sync_error into v_row from public.comment_automations where id = v_auto;
  perform isolation_test.record('automations', 'finish_comment_sync', 'postgres', 'a failed sync keeps the reason', v_row.synced_at is null and v_row.sync_error like '%not responding%', coalesce(v_row.sync_error, '-'));
  update public.comment_automations set sync_requested_at = now(), sync_started_at = null where id = v_auto;
  perform public.claim_comment_syncs(100);
  perform public.finish_comment_sync(v_auto, null);
  select synced_at, sync_error into v_row from public.comment_automations where id = v_auto;
  perform isolation_test.record('automations', 'finish_comment_sync', 'postgres', 'a good one records the time', v_row.synced_at is not null and v_row.sync_error is null, coalesce(v_row.sync_error, 'ok'));
  update public.comment_automations set sync_requested_at = now() - interval '12 minutes', sync_started_at = now() - interval '11 minutes', synced_at = null where id = v_auto;
  perform public.claim_comment_syncs(100);
  select sync_error into v_status from public.comment_automations where id = v_auto;
  perform isolation_test.record('automations', 'claim_comment_syncs', 'postgres', 'a sync that died says so', v_status like '%stopped%', coalesce(v_status, '-'));

  update public.comment_automations set enabled = false where org_id = v_a;
end;
$$;

-- C23. Billing: plan state changes only from verified events; replays, old events and forged plans change nothing ----
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b');
  res record; v_n int; v_res text; v_plan text; v_status text; v_bal int; v_bal0 int; v_msg text;
  v_t timestamptz := now() - interval '1 hour';
  v_brands_before int; v_brands_after int; v_org uuid; v_job uuid;
begin
  -- the provider's plan ids for the plans under test (rolled back with everything else)
  update public.plans set provider_plan_monthly = 'plan_pro_m', provider_plan_yearly = 'plan_pro_y' where id = 'pro';
  update public.plans set provider_plan_monthly = 'plan_starter_m' where id = 'starter';
  delete from public.subscriptions where org_id = v_a;
  v_bal0 := (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = v_a);

  -- who can do what ------------------------------------------------------------------------------------------
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.plans'));
  perform isolation_test.record('billing', 'plans', 'a_viewer', 'plans are readable', v_n >= 6, 'rows=' || v_n);
  v_n := isolation_test.count_as('anon', 'select count(*) from public.plans');
  perform isolation_test.record('billing', 'plans', 'anon', 'anonymous visitors read nothing', v_n <= 0);
  select * into res from isolation_test.try('a_owner', 'update public.plans set monthly_price_minor = 1');
  perform isolation_test.record('billing', 'plans', 'a_owner', 'prices cannot be edited by customers', coalesce(res.rows_affected, 0) = 0 or res.state = '42501');
  select * into res from isolation_test.try('a_owner', 'insert into public.plans (id, name) values (''free-for-all'', ''x'')');
  perform isolation_test.record('billing', 'plans', 'a_owner', 'plans cannot be added by customers', res.state = '42501');

  select * into res from isolation_test.try('a_owner', format('update public.organizations set plan_id = ''enterprise'' where id = %L', v_a));
  perform isolation_test.record('billing', 'organizations', 'a_owner', 'plan cannot be set from the browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('update public.organizations set trial_ends_at = now() + interval ''5 years'' where id = %L', v_a));
  perform isolation_test.record('billing', 'organizations', 'a_owner', 'trial cannot be extended from the browser', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('insert into public.subscriptions (org_id, provider, plan_id, billing_interval, status) values (%L, ''manual'', ''agency'', ''monthly'', ''active'')', v_a));
  perform isolation_test.record('billing', 'subscriptions', 'a_owner', 'a subscription cannot be made from the browser', res.state = '42501');
  select * into res from isolation_test.try('a_owner', format('select public.billing_apply_event(%L, ''razorpay'', ''evt-browser'', ''activated'', now(), ''sub_x'', ''plan_pro_m'', null, null, ''active'', now(), now() + interval ''30 days'')', v_a));
  perform isolation_test.record('billing', 'billing_apply_event', 'a_owner', 'an owner cannot apply a billing event', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.billing_start_checkout(%L, ''razorpay'', ''sub_x'', ''pro'', ''monthly'')', v_a));
  perform isolation_test.record('billing', 'billing_start_checkout', 'a_owner', 'an owner cannot record a checkout', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', 'select public.billing_enforce_expiry()');
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'a_owner', 'an owner cannot run the expiry job', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- checkout bookkeeping never changes the plan ----------------------------------------------------------------
  perform public.billing_start_checkout(v_a, 'razorpay', 'sub_A1', 'pro', 'monthly');
  select plan_id into v_plan from public.organizations where id = v_a;
  perform isolation_test.record('billing', 'billing_start_checkout', 'postgres', 'starting a checkout does not change the plan', v_plan = 'trial', v_plan);
  begin
    perform public.billing_start_checkout(v_a, 'razorpay', 'sub_A1', 'enterprise', 'monthly');
    perform isolation_test.record('billing', 'billing_start_checkout', 'postgres', 'a plan that cannot be bought is refused', false);
  exception when others then
    perform isolation_test.record('billing', 'billing_start_checkout', 'postgres', 'a plan that cannot be bought is refused', sqlstate = 'P0001', sqlerrm);
  end;

  -- the first paid event: plan, subscription and credits move together ------------------------------------------------
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-1', 'activated', v_t, 'sub_A1', 'plan_pro_m', null, null, 'active', v_t, v_t + interval '30 days');
  select plan_id into v_plan from public.organizations where id = v_a;
  select status into v_status from public.subscriptions where org_id = v_a;
  v_bal := (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = v_a);
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'a verified activation sets plan, status and credits',
    v_res = 'applied' and v_plan = 'pro' and v_status = 'active' and v_bal = v_bal0 + 4000, v_res || ' ' || v_plan || ' ' || v_status || ' bal=' || v_bal);

  -- a replay changes nothing; the same period is never granted twice ------------------------------------------------
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-1', 'activated', v_t, 'sub_A1', 'plan_pro_m', null, null, 'active', v_t, v_t + interval '30 days');
  v_n := (select count(*) from public.billing_events where org_id = v_a and event_id = 'evt-1');
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'the same event twice changes nothing',
    v_res = 'duplicate' and v_n = 1 and (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = v_a) = v_bal);
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-2', 'charged', v_t + interval '1 second', 'sub_A1', 'plan_pro_m', null, null, 'active', v_t, v_t + interval '30 days',
    '{"provider_invoice_id":"inv-1","provider_payment_id":"pay-1","amount_minor":1199900,"currency":"INR","status":"paid"}'::jsonb);
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'activated and charged in one period grant credits once',
    v_res = 'applied' and (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = v_a) = v_bal);
  v_n := (select count(*) from public.invoices where org_id = v_a and provider_invoice_id = 'inv-1' and status = 'paid' and amount_minor = 1199900);
  perform isolation_test.record('billing', 'invoices', 'postgres', 'the invoice is mirrored in the smallest unit', v_n = 1);

  -- out of order: an old "active" arriving after a failed payment does not undo it --------------------------------------
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-3', 'pending', v_t + interval '40 minutes', 'sub_A1', 'plan_pro_m', null, null, 'past_due', null, null);
  select status into v_status from public.subscriptions where org_id = v_a;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'a failed payment puts the workspace in grace',
    v_res = 'applied' and v_status = 'past_due' and (select grace_ends_at from public.subscriptions where org_id = v_a) > now() + interval '6 days');
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-old', 'charged', v_t + interval '10 minutes', 'sub_A1', 'plan_pro_m', null, null, 'active', v_t, v_t + interval '30 days');
  select status into v_status from public.subscriptions where org_id = v_a;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an older event does not overwrite newer state', v_res = 'stale' and v_status = 'past_due', v_res || ' ' || v_status);

  -- while payment has failed, AI spending is paused but nothing else is touched ---------------------------------------
  v_job := gen_random_uuid();
  begin
    perform public.credits_reserve(v_a, null, v_job, 5, 'reserve');
    perform isolation_test.record('billing', 'credits_reserve', 'postgres', 'AI is paused while payment has failed', false, 'ACCEPTED');
  exception when others then
    perform isolation_test.record('billing', 'credits_reserve', 'postgres', 'AI is paused while payment has failed', sqlerrm like 'BILLING_HOLD%', sqlerrm);
  end;

  -- paying again lifts the hold; the next period expires leftovers and grants afresh ---------------------------------------
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-4', 'charged', v_t + interval '50 minutes', 'sub_A1', 'plan_pro_m', null, null, 'active', v_t + interval '30 days', v_t + interval '60 days');
  v_bal := (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = v_a);
  select status into v_status from public.subscriptions where org_id = v_a;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'renewal: leftovers expire and the new period is granted once',
    v_res = 'applied' and v_status = 'active' and v_bal = 4000 and (select grace_ends_at from public.subscriptions where org_id = v_a) is null, v_res || ' bal=' || v_bal);
  perform public.credits_reserve(v_a, null, v_job, 5, 'reserve');
  perform isolation_test.record('billing', 'credits_reserve', 'postgres', 'AI works again after payment', true);
  perform public.credits_release(v_a, v_job);

  -- a plan we cannot map fails loudly and records nothing --------------------------------------------------------------------
  begin
    perform public.billing_apply_event(v_a, 'razorpay', 'evt-unknown', 'activated', v_t + interval '55 minutes', 'sub_A1', 'plan_nobody', null, null, 'active', v_t, v_t + interval '30 days');
    perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an unknown provider plan is refused', false, 'ACCEPTED');
  exception when others then
    perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an unknown provider plan is refused',
      sqlerrm like 'UNKNOWN_PLAN%' and not exists (select 1 from public.billing_events where event_id = 'evt-unknown'), sqlerrm);
  end;
  begin
    perform public.billing_apply_event(v_a, 'razorpay', 'evt-bad-status', 'activated', v_t, 'sub_A1', 'plan_pro_m', null, null, 'superuser', null, null);
    perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an unknown status is refused', false, 'ACCEPTED');
  exception when others then
    perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an unknown status is refused', sqlerrm like 'INVALID_EVENT%', sqlerrm);
  end;

  -- a late cancel of an OLD subscription cannot downgrade the current one -----------------------------------------------------
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-old-sub', 'cancelled', v_t + interval '58 minutes', 'sub_OLD', null, null, null, 'cancelled', null, null);
  select plan_id into v_plan from public.organizations where id = v_a;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an old subscription''s cancel does not touch the current plan', v_res = 'ignored' and v_plan = 'pro', v_res || ' ' || v_plan);

  -- upgrade inside a period grants only the difference ---------------------------------------------------------------------------
  update public.plans set provider_plan_monthly = 'plan_agency_m' where id = 'agency';
  v_bal := (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = v_a);
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-up', 'charged', v_t + interval '59 minutes', 'sub_A1', 'plan_agency_m', null, null, 'active', v_t + interval '30 days', v_t + interval '60 days');
  select plan_id into v_plan from public.organizations where id = v_a;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an upgrade mid-period adds only the extra credits',
    v_plan = 'agency' and (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = v_a) = v_bal + 11000, v_plan);

  -- cancellation: read-only, nothing deleted ------------------------------------------------------------------------------------
  select count(*) into v_brands_before from public.brands where org_id = v_a;
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-cancel', 'cancelled', now(), 'sub_A1', null, null, null, 'cancelled', null, null);
  select plan_id into v_plan from public.organizations where id = v_a;
  select count(*) into v_brands_after from public.brands where org_id = v_a;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'cancelled: the workspace becomes read-only', v_res = 'applied' and v_plan = 'free', v_res || ' ' || v_plan);
  perform isolation_test.record('billing', 'brands', 'postgres', 'no data is deleted when a plan ends', v_brands_before = v_brands_after and v_brands_after >= 1);
  select * into res from isolation_test.try('a_owner', format('insert into public.brands (org_id, name) values (%L, ''After cancel'')', v_a));
  perform isolation_test.record('billing', 'brands', 'a_owner', 'read-only: nothing new can be added', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.brands where org_id = %L', v_a));
  perform isolation_test.record('billing', 'brands', 'a_owner', 'read-only: existing data is still readable', v_n >= 1, 'rows=' || v_n);
  begin
    perform public.credits_reserve(v_a, null, gen_random_uuid(), 1, 'reserve');
    perform isolation_test.record('billing', 'credits_reserve', 'postgres', 'AI is paused on the read-only plan', false, 'ACCEPTED');
  exception when others then
    perform isolation_test.record('billing', 'credits_reserve', 'postgres', 'AI is paused on the read-only plan', sqlerrm like 'BILLING_HOLD%', sqlerrm);
  end;

  -- subscribing again after cancelling works (a new subscription takes over) -----------------------------------------------------
  perform public.billing_start_checkout(v_a, 'razorpay', 'sub_A2', 'starter', 'monthly');
  v_res := public.billing_apply_event(v_a, 'razorpay', 'evt-resub', 'activated', now() + interval '1 minute', 'sub_A2', 'plan_starter_m', null, null, 'active', now(), now() + interval '30 days');
  select plan_id into v_plan from public.organizations where id = v_a;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'subscribing again after cancelling restores the plan', v_res = 'applied' and v_plan = 'starter', v_res || ' ' || v_plan);
  begin
    perform public.billing_start_checkout(v_a, 'razorpay', 'sub_A3', 'pro', 'monthly');
    perform isolation_test.record('billing', 'billing_start_checkout', 'postgres', 'a second subscription is refused while one is active', false, 'ACCEPTED');
  exception when others then
    perform isolation_test.record('billing', 'billing_start_checkout', 'postgres', 'a second subscription is refused while one is active', sqlerrm like 'ALREADY_SUBSCRIBED%', sqlerrm);
  end;

  -- visibility ----------------------------------------------------------------------------------------------------------------------------
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.subscriptions where org_id = %L', v_a));
  perform isolation_test.record('billing', 'subscriptions', 'a_viewer', 'every member sees the plan state', v_n = 1, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.invoices where org_id = %L', v_a));
  perform isolation_test.record('billing', 'invoices', 'a_viewer', 'a viewer cannot read invoices', v_n <= 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.billing_events where org_id = %L', v_a));
  perform isolation_test.record('billing', 'billing_events', 'a_viewer', 'a viewer cannot read billing events', v_n <= 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.invoices where org_id = %L', v_a));
  perform isolation_test.record('billing', 'invoices', 'a_owner', 'an owner reads invoices', v_n >= 1, 'rows=' || v_n);
  v_n := isolation_test.count_as('b_owner', format('select count(*) from public.invoices where org_id = %L', v_a));
  perform isolation_test.record('billing', 'invoices', 'b_owner', 'another workspace reads none', v_n <= 0, 'rows=' || v_n);

  -- downgrade blockers: exactly what to remove, only for admins of that workspace ------------------------------------------------------
  update public.organizations set plan_id = 'enterprise' where id = v_a;
  insert into public.brands (org_id, name) values (v_a, 'Extra 1'), (v_a, 'Extra 2');
  v_n := isolation_test.count_as('a_owner', format('select over_by from public.billing_downgrade_blockers(%L, ''starter'') where limit_key = ''brands''', v_a));
  perform isolation_test.record('billing', 'billing_downgrade_blockers', 'a_owner', 'downgrade lists the brands that must go', v_n >= 2, 'over_by=' || v_n);
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.billing_downgrade_blockers(%L, ''enterprise'')', v_a));
  perform isolation_test.record('billing', 'billing_downgrade_blockers', 'a_owner', 'no blockers when everything fits', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.billing_downgrade_blockers(%L, ''starter'')', v_a));
  perform isolation_test.record('billing', 'billing_downgrade_blockers', 'a_viewer', 'a viewer gets no list', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('b_owner', format('select count(*) from public.billing_downgrade_blockers(%L, ''starter'')', v_a));
  perform isolation_test.record('billing', 'billing_downgrade_blockers', 'b_owner', 'another workspace gets no list', v_n = 0, 'rows=' || v_n);
  update public.organizations set plan_id = 'trial' where id = v_a;

  -- trial: 200 credits once; when it ends without a plan, AI pauses and the workspace becomes read-only -----------------------------------------
  insert into public.organizations (name, slug, created_by) values ('Trial End', 'iso-trial-end', isolation_test.id('c_user')) returning id into v_org;
  v_n := (select count(*) from public.credit_ledger where org_id = v_org and ref = 'trial-grant' and amount = 200 and kind = 'grant');
  perform isolation_test.record('billing', 'credit_ledger', 'postgres', 'a new workspace gets the 200 trial credits once', v_n = 1, 'rows=' || v_n);
  perform public.credits_grant(v_org, 200, 'trial-grant', null);
  v_n := (select count(*) from public.credit_ledger where org_id = v_org and ref = 'trial-grant');
  perform isolation_test.record('billing', 'credit_ledger', 'postgres', 'the trial grant cannot be repeated', v_n = 1, 'rows=' || v_n);
  update public.organizations set trial_ends_at = now() - interval '1 day' where id = v_org;
  begin
    perform public.credits_reserve(v_org, null, gen_random_uuid(), 1, 'reserve');
    perform isolation_test.record('billing', 'credits_reserve', 'postgres', 'AI is paused once the trial has ended', false, 'ACCEPTED');
  exception when others then
    perform isolation_test.record('billing', 'credits_reserve', 'postgres', 'AI is paused once the trial has ended', sqlerrm like 'BILLING_HOLD%', sqlerrm);
  end;
  v_n := public.billing_enforce_expiry();
  select plan_id into v_plan from public.organizations where id = v_org;
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'postgres', 'a trial that ended without a plan becomes read-only', v_n >= 1 and v_plan = 'free', v_plan);
  select plan_id into v_plan from public.organizations where id = v_b;
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'postgres', 'a running trial is left alone', v_plan = 'trial', v_plan);

  -- grace that ran out: downgraded to read-only by the expiry job, only that workspace ---------------------------------------------------------------
  update public.organizations set plan_id = 'pro' where id = v_b;
  update public.subscriptions set status = 'halted', grace_ends_at = now() - interval '1 hour', last_event_at = now() - interval '8 days' where org_id = v_b;
  v_n := public.billing_enforce_expiry();
  select plan_id into v_plan from public.organizations where id = v_b;
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'postgres', 'after the grace period the workspace becomes read-only', v_plan = 'free', v_plan);
  select plan_id into v_plan from public.organizations where id = v_a;
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'postgres', 'a paid workspace is not affected by another''s expiry', v_plan = 'trial', v_plan);
end;
$$;

-- P10b (pauses, and changing plan by UPI or bank mandate) --------------------------
do $$
declare
  res record; v_res text; v_plan text; v_sub public.subscriptions%rowtype;
  v_owner uuid := isolation_test.id('c_user'); v_a uuid := isolation_test.id('org_a');
  p uuid; q uuid; r uuid; s uuid; t uuid;
  v_t timestamptz := now() - interval '1 hour';
begin
  update public.plans set provider_plan_monthly = 'plan_pro_m' where id = 'pro';
  update public.plans set provider_plan_monthly = 'plan_agency_m' where id = 'agency';
  insert into public.organizations (name, slug, created_by) values ('Pause Co', 'iso-pause', v_owner) returning id into p;
  insert into public.organizations (name, slug, created_by) values ('Switch Co', 'iso-switch', v_owner) returning id into q;
  insert into public.organizations (name, slug, created_by) values ('Unconfirmed Co', 'iso-switch-2', v_owner) returning id into r;
  insert into public.organizations (name, slug, created_by) values ('Revoked Co', 'iso-switch-3', v_owner) returning id into s;
  insert into public.organizations (name, slug, created_by) values ('Early Co', 'iso-switch-4', v_owner) returning id into t;
  -- each starts on Pro, paid until 20 days from now
  perform public.billing_start_checkout(x.org, 'razorpay', x.sub, 'pro', 'monthly'),
          public.billing_apply_event(x.org, 'razorpay', 'e-start-' || x.sub, 'activated', v_t, x.sub, 'plan_pro_m', null, null, 'active', now() - interval '10 days', now() + interval '20 days')
    from (values (p, 'sub_P'), (q, 'sub_Q'), (r, 'sub_R'), (s, 'sub_S'), (t, 'sub_T')) as x(org, sub);

  -- paused: the paid time is kept, and nothing is charged twice -----------------------------------------------
  v_res := public.billing_apply_event(p, 'razorpay', 'e-pause', 'paused', v_t + interval '1 minute', 'sub_P', 'plan_pro_m', null, null, 'paused', null, null);
  select * into v_sub from public.subscriptions where org_id = p;
  select plan_id into v_plan from public.organizations where id = p;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'a paused plan lasts until the period already paid for ends',
    v_res = 'applied' and v_sub.status = 'paused' and v_plan = 'pro' and v_sub.grace_ends_at = v_sub.current_period_end, v_res || ' ' || v_sub.status || ' ' || v_plan);
  perform public.billing_enforce_expiry();
  select plan_id into v_plan from public.organizations where id = p;
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'postgres', 'paid time is not taken away early', v_plan = 'pro', v_plan);
  perform isolation_test.record('billing', 'will_be_charged', 'postgres', 'a paused plan can start charging again, so it still blocks deletion', private.will_be_charged(p));
  begin
    perform public.billing_start_checkout(p, 'razorpay', 'sub_P2', 'pro', 'monthly');
    perform isolation_test.record('billing', 'billing_start_checkout', 'postgres', 'no second subscription beside a paused one', false, 'ACCEPTED');
  exception when others then
    perform isolation_test.record('billing', 'billing_start_checkout', 'postgres', 'no second subscription beside a paused one', sqlerrm like 'ALREADY_SUBSCRIBED%', sqlerrm);
  end;
  update public.subscriptions set grace_ends_at = now() - interval '1 minute' where org_id = p;
  perform public.billing_enforce_expiry();
  select plan_id into v_plan from public.organizations where id = p;
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'postgres', 'still paused when the paid time ends: read-only', v_plan = 'free', v_plan);
  -- resumed, but nothing paid for the present yet: stays read-only until the charge arrives
  v_res := public.billing_apply_event(p, 'razorpay', 'e-resume-late', 'resumed', v_t + interval '2 minutes', 'sub_P', 'plan_pro_m', null, null, 'active', now() - interval '40 days', now() - interval '10 days');
  select plan_id into v_plan from public.organizations where id = p;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'resuming alone does not hand back an unpaid plan', v_res = 'applied' and v_plan = 'free', v_res || ' ' || v_plan);
  perform public.billing_apply_event(p, 'razorpay', 'e-charge-after', 'charged', v_t + interval '3 minutes', 'sub_P', 'plan_pro_m', null, null, 'active', now(), now() + interval '30 days');
  select plan_id into v_plan from public.organizations where id = p;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'the charge after resuming restores the plan', v_plan = 'pro', v_plan);

  -- UPI and mandates: the new subscription starts when the old one ends ---------------------------------------
  select * into res from isolation_test.try('a_owner', format('select public.billing_schedule_change(%L, ''razorpay'', ''sub_x'', ''agency'', ''monthly'')', v_a));
  perform isolation_test.record('billing', 'billing_schedule_change', 'a_owner', 'an owner cannot record a change', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.billing_confirm_change(%L, ''sub_x'')', v_a));
  perform isolation_test.record('billing', 'billing_confirm_change', 'a_owner', 'an owner cannot confirm a change', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  perform public.billing_mark_cancel_requested(q, true);
  perform public.billing_schedule_change(q, 'razorpay', 'sub_Q2', 'agency', 'monthly');
  perform isolation_test.record('billing', 'will_be_charged', 'postgres', 'a chosen next plan still blocks deletion', private.will_be_charged(q));
  select plan_id into v_plan from public.organizations where id = q;
  perform isolation_test.record('billing', 'billing_schedule_change', 'postgres', 'choosing a next plan changes nothing yet', v_plan = 'pro', v_plan);
  perform public.billing_confirm_change(q, 'sub_other');
  perform isolation_test.record('billing', 'billing_confirm_change', 'postgres', 'another subscription id confirms nothing',
    not (select next_confirmed from public.subscriptions where org_id = q));
  perform public.billing_apply_event(q, 'razorpay', 'e-auth', 'authenticated', v_t + interval '1 minute', 'sub_Q2', 'plan_agency_m', null, null, null, null, null);
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'the approval notice confirms the chosen plan',
    (select next_confirmed from public.subscriptions where org_id = q));
  v_res := public.billing_apply_event(q, 'razorpay', 'e-end', 'cancelled', v_t + interval '2 minutes', 'sub_Q', null, null, null, 'cancelled', null, null);
  select * into v_sub from public.subscriptions where org_id = q;
  select plan_id into v_plan from public.organizations where id = q;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'the old plan ending hands over to the confirmed one without going read-only',
    v_res = 'applied' and v_plan = 'pro' and v_sub.provider_subscription_id = 'sub_Q2' and v_sub.plan_id = 'agency' and v_sub.status = 'active'
    and v_sub.next_provider_subscription_id is null and not v_sub.cancel_requested and v_sub.grace_ends_at > now() + interval '6 days',
    v_res || ' ' || v_plan || ' ' || v_sub.status);
  perform public.billing_apply_event(q, 'razorpay', 'e-first', 'charged', v_t + interval '3 minutes', 'sub_Q2', 'plan_agency_m', null, null, 'active', now() + interval '20 days', now() + interval '50 days');
  select * into v_sub from public.subscriptions where org_id = q;
  select plan_id into v_plan from public.organizations where id = q;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'the first charge puts the new plan in place',
    v_plan = 'agency' and v_sub.grace_ends_at is null and (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = q) = 15000,
    v_plan || ' ' || (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = q));

  -- never approved: the old plan ends and nothing replaces it, until money arrives
  perform public.billing_mark_cancel_requested(r, true);
  perform public.billing_schedule_change(r, 'razorpay', 'sub_R2', 'agency', 'monthly');
  perform public.billing_apply_event(r, 'razorpay', 'e-end-r', 'cancelled', v_t + interval '2 minutes', 'sub_R', null, null, null, 'cancelled', null, null);
  select plan_id into v_plan from public.organizations where id = r;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'an unapproved next plan gives nothing', v_plan = 'free', v_plan);
  perform public.billing_apply_event(r, 'razorpay', 'e-first-r', 'charged', v_t + interval '3 minutes', 'sub_R2', 'plan_agency_m', null, null, 'active', now(), now() + interval '30 days');
  select plan_id into v_plan from public.organizations where id = r;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'if it was approved after all, the charge restores access', v_plan = 'agency', v_plan);

  -- the customer takes the new approval back before it starts
  perform public.billing_mark_cancel_requested(s, true);
  perform public.billing_schedule_change(s, 'razorpay', 'sub_S2', 'agency', 'monthly');
  v_res := public.billing_apply_event(s, 'razorpay', 'e-revoke', 'cancelled', v_t + interval '2 minutes', 'sub_S2', null, null, null, 'cancelled', null, null);
  select * into v_sub from public.subscriptions where org_id = s;
  select plan_id into v_plan from public.organizations where id = s;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'a withdrawn next plan leaves the present one alone',
    v_plan = 'pro' and v_sub.provider_subscription_id = 'sub_S' and v_sub.next_provider_subscription_id is null, v_res || ' ' || v_plan);

  -- the new one starts before the old one's end is reported
  perform public.billing_mark_cancel_requested(t, true);
  perform public.billing_schedule_change(t, 'razorpay', 'sub_T2', 'agency', 'monthly');
  perform public.billing_apply_event(t, 'razorpay', 'e-first-t', 'charged', v_t + interval '2 minutes', 'sub_T2', 'plan_agency_m', null, null, 'active', now(), now() + interval '30 days');
  v_res := public.billing_apply_event(t, 'razorpay', 'e-end-t', 'cancelled', v_t + interval '3 minutes', 'sub_T', null, null, null, 'cancelled', null, null);
  select * into v_sub from public.subscriptions where org_id = t;
  select plan_id into v_plan from public.organizations where id = t;
  perform isolation_test.record('billing', 'billing_apply_event', 'postgres', 'a late end of the old plan is ignored',
    v_res = 'ignored' and v_plan = 'agency' and v_sub.next_provider_subscription_id is null, v_res || ' ' || v_plan);

  -- handed over but the first charge never comes: read-only after the grace week
  update public.subscriptions set grace_ends_at = now() - interval '1 minute' where org_id = s;
  update public.organizations set plan_id = 'pro' where id = s;
  perform public.billing_enforce_expiry();
  select plan_id into v_plan from public.organizations where id = s;
  perform isolation_test.record('billing', 'billing_enforce_expiry', 'postgres', 'a handover that is never paid ends after the grace week', v_plan = 'free', v_plan);
end $$;

-- P10c (yearly plans get their credits month by month) --------------------------------
do $$
declare
  res record; v_owner uuid := isolation_test.id('c_user'); y uuid; m uuid; v_bal int;
begin
  update public.plans set provider_plan_monthly = 'plan_pro_m', provider_plan_yearly = 'plan_pro_y' where id = 'pro';
  insert into public.organizations (name, slug, created_by) values ('Yearly Co', 'iso-yearly', v_owner) returning id into y;
  insert into public.organizations (name, slug, created_by) values ('Monthly Co', 'iso-monthly', v_owner) returning id into m;
  perform public.billing_start_checkout(y, 'razorpay', 'sub_Y', 'pro', 'yearly');
  perform public.billing_apply_event(y, 'razorpay', 'e-y', 'activated', now() - interval '1 minute', 'sub_Y', 'plan_pro_y', null, null, 'active', now() - interval '65 days', now() + interval '300 days');
  perform public.billing_start_checkout(m, 'razorpay', 'sub_M', 'pro', 'monthly');
  perform public.billing_apply_event(m, 'razorpay', 'e-m', 'activated', now() - interval '1 minute', 'sub_M', 'plan_pro_m', null, null, 'active', now() - interval '40 days', now() + interval '1 day');

  select * into res from isolation_test.try('a_owner', 'select public.billing_grant_monthly_credits()');
  perform isolation_test.record('billing', 'billing_grant_monthly_credits', 'a_owner', 'an owner cannot hand out credits', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  perform public.billing_grant_monthly_credits();
  v_bal := (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = y);
  perform isolation_test.record('billing', 'billing_grant_monthly_credits', 'postgres', 'a yearly plan gets a fresh month, leftovers expired',
    v_bal = 4000 and (select count(*) from public.credit_ledger where org_id = y and ref like 'month:sub_Y:%' and kind = 'grant' and amount = 4000) = 1, 'bal=' || v_bal);
  perform public.credits_reserve(y, null, gen_random_uuid(), 100, 'reserve');
  perform public.billing_grant_monthly_credits();
  v_bal := (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = y);
  perform isolation_test.record('billing', 'billing_grant_monthly_credits', 'postgres', 'once a month only, however often it runs', v_bal = 3900, 'bal=' || v_bal);
  perform isolation_test.record('billing', 'billing_grant_monthly_credits', 'postgres', 'a monthly plan waits for its payment',
    not exists (select 1 from public.credit_ledger where org_id = m and ref like 'month:%'));

  -- a month later
  update public.subscriptions set current_period_start = now() - interval '100 days' where org_id = y;
  update public.subscriptions set status = 'paused' where org_id = y;
  perform public.billing_grant_monthly_credits();
  v_bal := (select coalesce(sum(amount), 0) from public.credit_ledger where org_id = y);
  perform isolation_test.record('billing', 'billing_grant_monthly_credits', 'postgres', 'a paused yearly plan still gets the months it has paid for', v_bal = 4000, 'bal=' || v_bal);

  update public.subscriptions set current_period_start = now() - interval '130 days', status = 'active' where org_id = y;
  update public.organizations set plan_id = 'free' where id = y;
  perform public.billing_grant_monthly_credits();
  perform isolation_test.record('billing', 'billing_grant_monthly_credits', 'postgres', 'nothing for a read-only workspace',
    (select count(*) from public.credit_ledger where org_id = y and ref like 'month:%' and kind = 'grant') = 2);
  update public.organizations set plan_id = 'pro' where id = y;
  update public.subscriptions set current_period_end = now() - interval '1 day' where org_id = y;
  perform public.billing_grant_monthly_credits();
  perform isolation_test.record('billing', 'billing_grant_monthly_credits', 'postgres', 'nothing once the paid year is over',
    (select count(*) from public.credit_ledger where org_id = y and ref like 'month:%' and kind = 'grant') = 2);
end $$;


-- C6. Revocation is immediate; suspended orgs are locked ---------------------------
do $$
declare
  v_org_a uuid := isolation_test.id('org_a');
  v_before int; v_after int; v_n int;
begin
  v_before := isolation_test.count_as('a_viewer', format('select count(*) from public.brands where org_id = %L', v_org_a));
  perform isolation_test.record('rules', 'revocation', 'a_viewer', 'positive control: member sees brands', v_before >= 1);

  -- suspended org: non-owner members see nothing; owner keeps read access for recovery
  update public.organizations set status = 'suspended' where id = v_org_a;
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.brands where org_id = %L', v_org_a));
  perform isolation_test.record('rules', 'suspended org', 'a_viewer', 'member loses access', v_n = 0);
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.organizations where id = %L', v_org_a));
  perform isolation_test.record('rules', 'suspended org', 'a_owner', 'owner can still see org', v_n = 1);
  update public.organizations set status = 'active' where id = v_org_a;

  -- removing a membership revokes access on the very next query
  delete from public.memberships where org_id = v_org_a and user_id = isolation_test.id('a_viewer');
  v_after := isolation_test.count_as('a_viewer', format('select count(*) from public.brands where org_id = %L', v_org_a));
  perform isolation_test.record('rules', 'revocation', 'a_viewer', 'removed member sees nothing', v_after = 0);
end;
$$;


-- C7. Deleting an organization must cascade cleanly (account closure / data deletion)
do $$
declare
  v_org uuid; res record; v_left int;
begin
  select * into res from isolation_test.try('c_user', 'select public.create_organization(''Disposable'', ''iso-disposable'')');
  -- c_user is rate limited by section C4, so seed the disposable org directly as superuser instead
  insert into public.organizations (name, slug, created_by) values ('Disposable', 'iso-disposable', isolation_test.id('b_owner')) returning id into v_org;
  insert into public.memberships (org_id, user_id, role) values (v_org, isolation_test.id('b_owner'), 'owner');
  insert into public.feature_access (org_id, user_id, feature, level) values (v_org, isolation_test.id('b_owner'), 'brand', 'full');
  insert into public.invitations (org_id, email, role, token_hash, invited_by)
    values (v_org, 'gone@isolation.test', 'viewer', repeat('7', 64), isolation_test.id('b_owner'));
  insert into public.brands (org_id, name) values (v_org, 'Disposable brand');

  select * into res from isolation_test.try('postgres', format('delete from public.organizations where id = %L', v_org));
  perform isolation_test.record('rules', 'organizations', 'postgres', 'org deletion cascades without audit FK errors', res.state is null, res.state || ' ' || coalesce(res.msg, ''));

  select (select count(*) from public.memberships where org_id = v_org)
       + (select count(*) from public.brands where org_id = v_org)
       + (select count(*) from public.invitations where org_id = v_org)
       + (select count(*) from public.feature_access where org_id = v_org) into v_left;
  perform isolation_test.record('rules', 'organizations', 'postgres', 'no orphan rows after org deletion', v_left = 0, v_left || ' orphan row(s)');
end;
$$;

-- C21. The review queue: approve a ready post directly, and replace its creative -----------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a');
  v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a');
  v_admin uuid := isolation_test.id('a_admin');
  v_editor uuid := isolation_test.id('c_user');
  v_reviewer uuid := isolation_test.id('d_user');
  v_path text := 'org/' || isolation_test.id('org_a')::text || '/c21/';
  res record; v_n int; v_status text; v_type text;
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; i5 uuid; v_new uuid; v_new2 uuid; v_asset_b uuid; v_logo uuid;
begin
  -- approving straight from the queue ------------------------------------------------------------------------
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by)
    values (v_a, v_brand, 'image', 'ready', 'Q1', 'by the editor', v_editor) returning id into i1;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (v_a, i1, 0, 'image', v_path || 'old.jpg');
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by)
    values (v_a, v_brand, 'caption', 'ready', 'Q2', 'by the admin', v_admin) returning id into i2;

  select * into res from isolation_test.try('c_user', format('select public.decide_review(%L, ''approve'')', i2));
  perform isolation_test.record('review_queue', 'decide_review', 'c_user', 'an editor cannot approve a ready post', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_viewer', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('review_queue', 'decide_review', 'a_viewer', 'a viewer cannot approve a ready post', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('review_queue', 'decide_review', 'b_owner', 'another workspace cannot approve our ready post', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('select public.decide_review(%L, ''approve'')', i2));
  select status into v_status from public.content_items where id = i2;
  select count(*) into v_n from public.review_requests where content_item_id = i2;
  perform isolation_test.record('review_queue', 'decide_review', 'a_admin', 'the writer still cannot approve their own ready post', res.state is not null and v_status = 'ready' and v_n = 0, coalesce(res.msg, 'ACCEPTED') || ' status=' || v_status || ' requests=' || v_n);

  select * into res from isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i1));
  select status into v_status from public.content_items where id = i1;
  select count(*) into v_n from public.review_requests where content_item_id = i1 and status = 'approved' and decided_by = v_reviewer and submitted_by = v_editor;
  perform isolation_test.record('review_queue', 'decide_review', 'd_user', 'a reviewer approves a ready post directly, and it is on record', res.state is null and v_status = 'approved' and v_n = 1, coalesce(res.msg, 'status=' || v_status || ' records=' || v_n));

  insert into public.content_items (org_id, brand_id, type, status, body, created_by) values (v_a, v_brand, 'caption', 'draft', 'unfinished', v_editor) returning id into i3;
  select * into res from isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i3));
  perform isolation_test.record('review_queue', 'decide_review', 'd_user', 'a draft cannot be approved without being sent', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  insert into public.content_items (org_id, brand_id, type, status, body, created_by) values (v_a, v_brand, 'caption', 'rejected', 'sent back', v_editor) returning id into i4;
  select * into res from isolation_test.try('d_user', format('select public.decide_review(%L, ''approve'')', i4));
  perform isolation_test.record('review_queue', 'decide_review', 'd_user', 'a sent-back post cannot be approved until it is sent again', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  perform isolation_test.try('d_user', format('select * from public.decide_reviews(array[%L]::uuid[], ''send_back'', ''wrong photo'')', i2));
  select status into v_status from public.content_items where id = i2;
  perform isolation_test.record('review_queue', 'decide_reviews', 'd_user', 'a reviewer sends a ready post back with a note', v_status = 'rejected', 'status=' || v_status);

  -- replacing the creative -----------------------------------------------------------------------------------
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes)
    values (v_a, v_brand, v_path || 'new.jpg', 'post-image', 'image/jpeg', 10) returning id into v_new;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes)
    values (v_a, v_brand, v_path || 'new.mp4', 'post-video', 'video/mp4', 10) returning id into v_new2;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes)
    values (v_a, v_brand, v_path || 'logo.png', 'logo', 'image/png', 10) returning id into v_logo;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes)
    values (v_b, isolation_test.id('brand_b'), 'org/' || v_b || '/c21/b.jpg', 'post-image', 'image/jpeg', 10) returning id into v_asset_b;

  select * into res from isolation_test.try('a_viewer', format('select public.replace_content_media(%L, array[%L]::uuid[])', i1, v_new));
  perform isolation_test.record('review_queue', 'replace_content_media', 'a_viewer', 'a viewer cannot replace a creative', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.replace_content_media(%L, array[%L]::uuid[])', i1, v_asset_b));
  perform isolation_test.record('review_queue', 'replace_content_media', 'b_owner', 'another workspace cannot replace our creative', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.replace_content_media(%L, array[%L]::uuid[])', i1, v_asset_b));
  select count(*) into v_n from public.content_item_media where content_item_id = i1 and path = v_path || 'old.jpg';
  perform isolation_test.record('review_queue', 'replace_content_media', 'c_user', 'another workspace''s file is refused and nothing changes', res.state is not null and v_n = 1, coalesce(res.msg, 'ACCEPTED') || ' old=' || v_n);
  select * into res from isolation_test.try('c_user', format('select public.replace_content_media(%L, array[%L]::uuid[])', i1, v_logo));
  perform isolation_test.record('review_queue', 'replace_content_media', 'c_user', 'a logo is not a creative', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.replace_content_media(%L, ''{}''::uuid[])', i1));
  perform isolation_test.record('review_queue', 'replace_content_media', 'c_user', 'an empty replacement is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('c_user', format('select public.replace_content_media(%L, array[%L]::uuid[])', i1, v_new));
  select status, type into v_status, v_type from public.content_items where id = i1 and approved_at is null and edited_by = v_editor;
  select count(*) into v_n from public.content_item_media where content_item_id = i1 and path = v_path || 'new.jpg' and position = 0;
  perform isolation_test.record('review_queue', 'replace_content_media', 'c_user', 'replacing an approved creative takes the approval away', res.state is null and v_status = 'ready' and v_type = 'image' and v_n = 1, coalesce(res.msg, 'status=' || coalesce(v_status, '-') || ' rows=' || v_n));

  select * into res from isolation_test.try('c_user', format('select public.replace_content_media(%L, array[%L]::uuid[])', i2, v_new2));
  select status, type into v_status, v_type from public.content_items where id = i2;
  perform isolation_test.record('review_queue', 'replace_content_media', 'c_user', 'a sent-back post goes back to ready, with its new type', res.state is null and v_status = 'ready' and v_type = 'video', coalesce(res.msg, 'status=' || v_status || ' type=' || v_type));
  select count(*) into v_n from public.content_activity where content_item_id = i2 and kind = 'reopened' and actor_id = v_editor;
  perform isolation_test.record('review_queue', 'content_activity', 'postgres', 'and the history says who replaced it', v_n = 1, 'entries=' || v_n);

  insert into public.content_items (org_id, brand_id, type, status, body, created_by) values (v_a, v_brand, 'caption', 'published', 'already out', v_editor) returning id into i5;
  select * into res from isolation_test.try('a_owner', format('select public.replace_content_media(%L, array[%L]::uuid[])', i5, v_new));
  perform isolation_test.record('review_queue', 'replace_content_media', 'a_owner', 'a published post cannot be changed', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('review_queue', 'replace_content_media', 'anon', 'cannot execute signed out',
    not has_function_privilege('anon', 'public.replace_content_media(uuid, uuid[])', 'execute'));
end;
$$;

-- Blog: who may write, who may approve, and that an approval is for what was read ------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_brand uuid := isolation_test.id('brand_a');
  v_editor uuid := isolation_test.id('c_user'); v_reviewer uuid := isolation_test.id('d_user'); v_admin uuid := isolation_test.id('a_admin');
  v_ins text := 'insert into public.blog_posts (org_id, brand_id, title, slug, body) values (%L, %L, %L, %L, ''[{"type":"divider"}]'')';
  v_post uuid; v_post2 uuid; v_asset_b uuid;
  res record; v_n int; v_ver int; v_status text; v_who uuid;
begin
  update public.organizations set plan_id = 'trial', status = 'active' where id = v_a;
  insert into public.memberships (org_id, user_id, role) values (v_a, v_editor, 'editor'), (v_a, v_reviewer, 'reviewer')
    on conflict (org_id, user_id) do update set role = excluded.role, status = 'active';
  delete from public.feature_access where org_id = v_a and user_id in (v_editor, v_reviewer) and feature in ('blog', 'review');
  -- an earlier section switched this person's notices off
  delete from public.notification_prefs where org_id = v_a and user_id = v_reviewer;

  -- writing
  select * into res from isolation_test.try('c_user', format(v_ins, v_a, v_brand, 'Editor post', 'editor-post'));
  select id into v_post from public.blog_posts where org_id = v_a and slug = 'editor-post' and status = 'draft' and created_by = v_editor and edited_by = v_editor;
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'positive control: an editor can write a post', res.state is null and v_post is not null, coalesce(res.msg, 'not found'));
  select * into res from isolation_test.try('d_user', format(v_ins, v_a, v_brand, 'Reviewer post', 'reviewer-post'));
  perform isolation_test.record('blog', 'blog_posts', 'd_user', 'someone with view access cannot write', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format(v_ins, v_a, isolation_test.id('brand_b'), 'Wrong brand', 'wrong-brand'));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'the brand of another workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select id into v_asset_b from public.media_assets where org_id = isolation_test.id('org_b') limit 1;
  select * into res from isolation_test.try('c_user', format('update public.blog_posts set cover_asset_id = %L where id = %L', v_asset_b, v_post));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'a picture of another workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format(v_ins, v_a, v_brand, 'Same address', 'editor-post'));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'two posts of a brand cannot share an address', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));

  -- nobody can claim that a job wrote their post, or attach someone else's job
  select * into res from isolation_test.try('c_user', format('update public.blog_posts set draft_job_id = (select id from public.jobs limit 1) where id = %L', v_post));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'the link to a drafting job cannot be set by hand', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- nobody can set the outcome by hand
  select * into res from isolation_test.try('c_user', format('update public.blog_posts set status = ''approved'' where id = %L', v_post));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'an editor cannot mark a post approved', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('update public.blog_posts set status = ''approved'', decided_by = %L where id = %L', v_admin, v_post));
  perform isolation_test.record('blog', 'blog_posts', 'a_owner', 'not even an owner can write the outcome directly', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('update public.blog_posts set status = ''approved'', decided_by = %L where id = %L', v_admin, v_post));
  perform isolation_test.record('blog', 'blog_posts', 'postgres', 'server code cannot approve a draft nobody sent', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- approving
  select * into res from isolation_test.try('a_admin', format('select public.decide_blog_post(%L, 1, ''approve'')', v_post));
  perform isolation_test.record('blog', 'decide_blog_post', 'a_admin', 'a draft cannot be approved before it is sent', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('d_user', format('select public.submit_blog_post(%L)', v_post));
  perform isolation_test.record('blog', 'submit_blog_post', 'd_user', 'someone with view access cannot send it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.submit_blog_post(%L)', v_post));
  perform isolation_test.record('blog', 'submit_blog_post', 'b_owner', 'another workspace cannot send it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('select public.submit_blog_post(%L, ''please check'')', v_post));
  select status into v_status from public.blog_posts where id = v_post;
  perform isolation_test.record('blog', 'submit_blog_post', 'c_user', 'positive control: the writer sends it', res.state is null and v_status = 'in_review', coalesce(res.msg, v_status));
  select count(*) into v_n from public.notifications where link = '/blog/' || v_post and type = 'assigned_for_review' and user_id = v_reviewer;
  perform isolation_test.record('blog', 'notifications', 'postgres', 'the approver is told', v_n = 1, 'rows=' || v_n);
  select count(*) into v_n from public.notifications where link = '/blog/' || v_post and user_id in (v_editor, isolation_test.id('a_viewer'), isolation_test.id('b_owner'));
  perform isolation_test.record('blog', 'notifications', 'postgres', 'and nobody who cannot approve', v_n = 0, 'rows=' || v_n);
  select * into res from isolation_test.try('c_user', format('select public.decide_blog_post(%L, 1, ''approve'')', v_post));
  perform isolation_test.record('blog', 'decide_blog_post', 'c_user', 'an editor cannot approve', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.decide_blog_post(%L, 1, ''approve'')', v_post));
  perform isolation_test.record('blog', 'decide_blog_post', 'b_owner', 'another workspace cannot approve', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('d_user', format('select public.decide_blog_post(%L, 7, ''approve'')', v_post));
  perform isolation_test.record('blog', 'decide_blog_post', 'd_user', 'a version that was not read cannot be approved', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('d_user', format('select public.decide_blog_post(%L, 1, ''send_back'')', v_post));
  perform isolation_test.record('blog', 'decide_blog_post', 'd_user', 'sending back needs a reason', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('d_user', format('select public.decide_blog_post(%L, 1, ''approve'')', v_post));
  select status, decided_by into v_status, v_who from public.blog_posts where id = v_post;
  perform isolation_test.record('blog', 'decide_blog_post', 'd_user', 'positive control: a reviewer approves', res.state is null and v_status = 'approved' and v_who = v_reviewer, coalesce(res.msg, v_status));
  select count(*) into v_n from public.audit_log where org_id = v_a and action = 'blog.approved' and target_id = v_post::text and actor_id = v_reviewer;
  perform isolation_test.record('blog', 'audit_log', 'postgres', 'the approval is on record', v_n = 1, 'rows=' || v_n);

  -- changing an approved post
  select * into res from isolation_test.try('c_user', format('update public.blog_posts set excerpt = ''changed later'' where id = %L', v_post));
  select status, version, decided_by into v_status, v_ver, v_who from public.blog_posts where id = v_post;
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'changing an approved post makes it a draft again', res.state is null and v_status = 'draft' and v_ver = 2 and v_who is null, coalesce(res.msg, v_status || ' v' || v_ver));

  -- the second person: whoever wrote or last changed it cannot approve
  perform isolation_test.try('a_admin', format(v_ins, v_a, v_brand, 'Admin post', 'admin-post'));
  select id into v_post2 from public.blog_posts where org_id = v_a and slug = 'admin-post';
  perform isolation_test.try('a_admin', format('select public.submit_blog_post(%L)', v_post2));
  select * into res from isolation_test.try('a_admin', format('select public.decide_blog_post(%L, 1, ''approve'')', v_post2));
  perform isolation_test.record('blog', 'decide_blog_post', 'a_admin', 'the writer cannot approve their own post', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.try('a_admin', format('update public.blog_posts set excerpt = ''admin words'' where id = %L', v_post));
  perform isolation_test.try('c_user', format('select public.submit_blog_post(%L)', v_post));
  select * into res from isolation_test.try('a_admin', format('select public.decide_blog_post(%L, 3, ''approve'')', v_post));
  perform isolation_test.record('blog', 'decide_blog_post', 'a_admin', 'the last person to change it cannot approve it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('select public.decide_blog_post(%L, 3, ''send_back'', ''shorter please'')', v_post));
  select status into v_status from public.blog_posts where id = v_post;
  perform isolation_test.record('blog', 'decide_blog_post', 'a_admin', 'but may send it back', res.state is null and v_status = 'sent_back', coalesce(res.msg, v_status));
  update public.organizations set plan_id = 'starter' where id = v_a;
  select * into res from isolation_test.try('a_admin', format('select public.decide_blog_post(%L, 1, ''approve'')', v_post2));
  perform isolation_test.record('blog', 'decide_blog_post', 'a_admin', 'without the two-person rule the writer may approve after sending', res.state is null, coalesce(res.msg, ''));
  update public.organizations set plan_id = 'trial' where id = v_a;

  -- taking it back, and deleting
  perform isolation_test.try('c_user', format('select public.submit_blog_post(%L)', v_post));
  select * into res from isolation_test.try('b_owner', format('select public.withdraw_blog_post(%L)', v_post));
  perform isolation_test.record('blog', 'withdraw_blog_post', 'b_owner', 'another workspace cannot take it back', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format('delete from public.blog_posts where id = %L', v_post));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'a writer cannot delete a post that is waiting for approval', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('c_user', format('select public.withdraw_blog_post(%L)', v_post));
  select status into v_status from public.blog_posts where id = v_post;
  perform isolation_test.record('blog', 'withdraw_blog_post', 'c_user', 'positive control: the writer takes it back', res.state is null and v_status = 'draft', coalesce(res.msg, v_status));
  select * into res from isolation_test.try('c_user', format('delete from public.blog_posts where id = %L', v_post2));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'a writer cannot delete a post by someone else', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('c_user', format('delete from public.blog_posts where id = %L', v_post));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'positive control: a writer deletes their own draft', res.rows_affected = 1, coalesce(res.msg, 'rows=' || res.rows_affected));

  -- a set level beats the role
  insert into public.feature_access (org_id, user_id, feature, level) values (v_a, v_editor, 'blog', 'view');
  select * into res from isolation_test.try('c_user', format(v_ins, v_a, v_brand, 'Blocked', 'blocked'));
  perform isolation_test.record('blog', 'blog_posts', 'c_user', 'an editor set to view for the blog cannot write', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  v_n := isolation_test.count_as('c_user', format('select level from public.my_feature_levels(%L) where feature = ''blog''', v_a));
  perform isolation_test.record('blog', 'my_feature_levels', 'c_user', 'the blog is listed with its level', v_n = 1, 'level=' || v_n);
end;
$$;

-- Connected websites: the password stays on the server, and only what was approved can be sent -------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_brand uuid := isolation_test.id('brand_a'); v_admin uuid := isolation_test.id('a_admin'); v_viewer uuid := isolation_test.id('a_viewer');
  v_site uuid; v_site_b uuid; v_post uuid; v_job uuid; v_job2 uuid; v_pub uuid; v_other uuid;
  res record; v_row record; v_n int; f text;
begin
  select id into v_site from public.blog_sites where org_id = v_a;
  select id into v_site_b from public.blog_sites where org_id = isolation_test.id('org_b');

  -- reading and writing by hand
  foreach f in array array['login', 'secret_id', '*'] loop
    select * into res from isolation_test.try('a_owner', format('select %s from public.blog_sites', f));
    perform isolation_test.record('blog', 'blog_sites', 'a_owner', 'cannot read the login (' || f || ')', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  v_n := isolation_test.count_as('a_owner', 'select count(id) from public.blog_sites');
  perform isolation_test.record('blog', 'blog_sites', 'a_owner', 'positive control: a member sees the websites of their own workspace only', v_n = 1, 'rows=' || v_n);
  foreach f in array array[
    format('update public.blog_sites set url = ''https://evil.example'' where id = %L', v_site),
    format('delete from public.blog_sites where id = %L', v_site),
    format('update public.blog_publications set remote_id = ''1'' where site_id = %L', v_site),
    format('insert into public.blog_publications (org_id, brand_id, post_id, site_id) select org_id, brand_id, id, %L from public.blog_posts limit 1', v_site)
  ] loop
    select * into res from isolation_test.try('a_owner', f);
    perform isolation_test.record('blog', 'blog_sites', 'a_owner', 'not even an owner can write here directly: ' || left(f, 30), res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  foreach f in array array[
    'public.blog_site_save(uuid,uuid,uuid,text,text,text,text,text,text,text,text,jsonb)', 'public.blog_site_login(uuid)', 'public.blog_site_disconnect(uuid,uuid)',
    'public.claim_blog_publication(uuid)', 'public.complete_blog_publication(uuid,uuid,text,text,int)'
  ] loop
    perform isolation_test.record('blog', split_part(f, '(', 1), 'authenticated', 'cannot execute, the server can',
      not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and has_function_privilege('service_role', f, 'execute'));
  end loop;

  -- the password
  select * into v_row from public.blog_site_login(v_site);
  select count(*) into v_n from vault.secrets where secret = 'fixture-site-a';
  perform isolation_test.record('blog', 'blog_site_login', 'postgres', 'returns what was saved, which is stored encrypted', v_row.login = 'maya' and v_row.secret = 'fixture-site-a' and v_n = 0, 'plain rows=' || v_n);
  select * into res from isolation_test.try('postgres', format('select public.blog_site_save(%L, %L, null, ''wordpress'', ''https://x.example'', ''X'', ''https://x.example/'', ''https://x.example/'', '''', ''m'', ''s'')', v_a, isolation_test.id('brand_b')));
  perform isolation_test.record('blog', 'blog_site_save', 'postgres', 'the brand of another workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('blog', 'blog_site_disconnect', 'postgres', 'another workspace cannot disconnect it', not public.blog_site_disconnect(v_site, isolation_test.id('org_b')));
  perform public.blog_site_disconnect(v_site, v_a);
  select count(*) into v_n from vault.decrypted_secrets where decrypted_secret = 'fixture-site-a';
  perform isolation_test.record('blog', 'blog_site_disconnect', 'postgres', 'disconnecting deletes the password and keeps the row',
    v_n = 0 and exists (select 1 from public.blog_sites where id = v_site and status = 'disconnected' and secret_id is null), 'left=' || v_n);
  v_other := public.blog_site_save(v_a, v_brand, v_admin, 'wordpress', 'https://a.example', 'Site a', 'https://a.example/wp-json/', 'https://a.example/wp-admin/', 'Maya', 'maya', 'fixture-site-a2');
  select * into v_row from public.blog_site_login(v_site);
  perform isolation_test.record('blog', 'blog_site_save', 'postgres', 'connecting the same website again uses the same row', v_other = v_site and v_row.secret = 'fixture-site-a2');

  -- Webflow: known by its id, so a new domain does not make a second website
  v_other := public.blog_site_save(v_a, v_brand, v_admin, 'webflow', 'https://w.webflow.io', 'W', 'https://api.webflow.com/v2/', 'https://webflow.com/design/w', '', '', 'fixture-webflow', '{"siteId":"s1","collectionId":"c1"}');
  v_pub := public.blog_site_save(v_a, v_brand, v_admin, 'webflow', 'https://w.example', 'W', 'https://api.webflow.com/v2/', 'https://webflow.com/design/w', '', '', 'fixture-webflow', '{"siteId":"s1","collectionId":"c2"}');
  perform isolation_test.record('blog', 'blog_site_save', 'postgres', 'a Webflow site with a new address keeps its row', v_other = v_pub
    and exists (select 1 from public.blog_sites where id = v_other and url = 'https://w.example' and settings ->> 'collectionId' = 'c2'));
  select * into res from isolation_test.try('postgres', format('select public.blog_site_save(%L, %L, null, ''webflow'', ''https://v.example'', ''V'', ''https://api.webflow.com/v2/'', ''https://webflow.com/'', '''', '''', ''s'')', v_a, v_brand));
  perform isolation_test.record('blog', 'blog_site_save', 'postgres', 'a Webflow site without its collection is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.blog_site_save(%L, %L, null, ''wordpress'', ''https://v.example'', ''V'', ''https://v.example/'', ''https://v.example/'', '''', '''', ''s'')', v_a, v_brand));
  perform isolation_test.record('blog', 'blog_site_save', 'postgres', 'WordPress still needs a login name', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  delete from public.blog_sites where id = v_other;

  -- sending
  update public.organizations set status = 'active' where id = v_a;
  insert into public.blog_posts (org_id, brand_id, title, slug, body, created_by, edited_by) values (v_a, v_brand, 'To send', 'to-send', '[{"type":"divider"}]', v_viewer, v_viewer) returning id into v_post;
  insert into public.jobs (org_id, brand_id, kind, created_by, input_ref) values (v_a, v_brand, 'blog.publish', v_viewer, jsonb_build_object('postId', v_post, 'siteId', v_site, 'version', 1, 'live', true)) returning id into v_job;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'a draft cannot be sent', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.blog_posts set status = 'in_review', submitted_by = v_viewer where id = v_post;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'nor one that is waiting for approval', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.blog_posts set status = 'approved', decided_by = v_admin, decided_at = now() where id = v_post;

  update public.jobs set input_ref = jsonb_set(input_ref, '{version}', '2') where id = v_job;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'nor another version than the approved one', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.jobs set input_ref = jsonb_build_object('postId', v_post, 'siteId', v_site_b, 'version', 1, 'live', true) where id = v_job;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'nor to the website of another workspace', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.jobs set input_ref = jsonb_build_object('postId', (select id from public.blog_posts where slug = 'org-b-secret'), 'siteId', v_site, 'version', 1, 'live', true) where id = v_job;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'nor the post of another workspace', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.jobs set input_ref = jsonb_build_object('postId', v_post, 'siteId', v_site, 'version', 1, 'live', true) where id = v_job;
  update public.blog_sites set status = 'needs_reconnect' where id = v_site;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'nor to a website whose login stopped working', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.blog_sites set status = 'active' where id = v_site;

  select publication_id into v_pub from public.claim_blog_publication(v_job);
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'positive control: the approved version can be sent, and tried again by the same job',
    v_pub is not null and v_pub = (select publication_id from public.claim_blog_publication(v_job)));
  insert into public.jobs (org_id, brand_id, kind, created_by, input_ref) select org_id, brand_id, kind, created_by, input_ref from public.jobs where id = v_job returning id into v_job2;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job2));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'two jobs cannot send the same post at once', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.complete_blog_publication(%L, %L, null, ''live'', 1)', v_job, v_pub));
  perform isolation_test.record('blog', 'complete_blog_publication', 'postgres', 'nothing counts as published before the website gave it an id', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  update public.blog_publications set remote_id = '12' where id = v_pub;
  select * into res from isolation_test.try('postgres', format('select public.complete_blog_publication(%L, %L, null, ''live'', 1)', v_job2, v_pub));
  perform isolation_test.record('blog', 'complete_blog_publication', 'postgres', 'another job cannot finish it', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  perform public.complete_blog_publication(v_job, v_pub, 'https://a.example/to-send/', 'live', 1);
  perform isolation_test.record('blog', 'complete_blog_publication', 'postgres', 'positive control: it is recorded, with an audit entry',
    exists (select 1 from public.blog_publications where id = v_pub and version = 1 and remote_status = 'live' and published_by = v_viewer and sending_job is null)
    and exists (select 1 from public.audit_log where org_id = v_a and action = 'blog.published' and target_id = v_post::text));

  -- a job that died does not block the next one
  perform public.claim_blog_publication(v_job);
  update public.jobs set status = 'failed' where id = v_job;
  select * into res from isolation_test.try('postgres', format('select * from public.claim_blog_publication(%L)', v_job2));
  perform isolation_test.record('blog', 'claim_blog_publication', 'postgres', 'a job that ended does not hold the post', res.state is null, coalesce(res.msg, ''));

  delete from public.blog_sites where id = v_site;
  select count(*) into v_n from vault.decrypted_secrets where decrypted_secret = 'fixture-site-a2';
  perform isolation_test.record('blog', 'blog_sites', 'postgres', 'deleting a website deletes its password', v_n = 0, 'left=' || v_n);
end;
$$;

-- A custom website reads posts with a key: only approved copies, only its own ------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b'); v_brand uuid := isolation_test.id('brand_a'); v_admin uuid := isolation_test.id('a_admin');
  v_site uuid; v_again uuid; v_site_b uuid; v_wp uuid; v_post uuid; v_post2 uuid; v_asset uuid; v_asset2 uuid; v_read jsonb; v_path text;
  res record; v_n int; v_done boolean; f text;
  v_key text := repeat('a', 64); v_key2 text := repeat('b', 64);
  v_data jsonb := '{"slug":"live-post","title":"Live post","date":"2026-12-25","html":"<p>approved words</p>","css":"","fonts":[],"structuredData":[]}';
  v_publish text := 'select public.blog_live_publish(%L, %L, %L, %L, %s, ''https://c.example/blog/live-post'', %L, %L)';
begin
  foreach f in array array[
    'public.blog_site_connect_custom(uuid,uuid,uuid,text,text,text,text)', 'public.blog_live_publish(uuid,uuid,uuid,uuid,int,text,jsonb,jsonb)',
    'public.blog_live_remove(uuid,uuid,uuid,uuid)', 'public.blog_live_read(text,text)', 'public.blog_live_picture(uuid,uuid)'
  ] loop
    perform isolation_test.record('blog', split_part(f, '(', 1), 'authenticated', 'cannot execute, the server can',
      not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and has_function_privilege('service_role', f, 'execute'));
  end loop;
  select * into res from isolation_test.try('a_owner', 'select key_hash from public.blog_sites');
  perform isolation_test.record('blog', 'blog_sites', 'a_owner', 'cannot read the key''s fingerprint', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  update public.organizations set status = 'active' where id in (v_a, v_b);
  select * into res from isolation_test.try('postgres', format('select public.blog_site_connect_custom(%L, %L, null, ''https://c.example/blog'', ''C'', %L, ''php'')', v_a, isolation_test.id('brand_b'), v_key));
  perform isolation_test.record('blog', 'blog_site_connect_custom', 'postgres', 'the brand of another workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  v_site := public.blog_site_connect_custom(v_a, v_brand, v_admin, 'https://c.example/blog', 'c.example', v_key, 'php');
  v_again := public.blog_site_connect_custom(v_a, v_brand, v_admin, 'https://c.example/blog', 'c.example', v_key2, 'node');
  perform isolation_test.record('blog', 'blog_site_connect_custom', 'postgres', 'connecting again keeps the row and replaces the key',
    v_again = v_site and public.blog_live_read(v_key) is null and public.blog_live_read(v_key2) is not null and (select settings ->> 'kit' from public.blog_sites where id = v_site) = 'node');
  v_site_b := public.blog_site_connect_custom(v_b, isolation_test.id('brand_b'), null, 'https://d.example/blog', 'd.example', repeat('c', 64), 'php');
  select id into v_wp from public.blog_sites where org_id = v_a and kind = 'wordpress' limit 1;

  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes, created_by)
    values (v_a, v_brand, 'org/' || v_a || '/brand/' || v_brand || '/blog/live.png', 'blog-image', 'image/png', 10, v_admin) returning id into v_asset;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes, created_by)
    values (v_a, v_brand, 'org/' || v_a || '/brand/' || v_brand || '/blog/unused.png', 'blog-image', 'image/png', 10, v_admin) returning id into v_asset2;
  insert into public.blog_posts (org_id, brand_id, title, slug, body, cover_asset_id, created_by, edited_by)
    values (v_a, v_brand, 'Live post', 'live-post', '[{"type":"divider"}]', v_asset, isolation_test.id('a_viewer'), isolation_test.id('a_viewer')) returning id into v_post;

  select * into res from isolation_test.try('postgres', format(v_publish, v_a, v_admin, v_post, v_site, 1, v_data, jsonb_build_object(v_asset, true)));
  perform isolation_test.record('blog', 'blog_live_publish', 'postgres', 'a draft cannot be shown', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.blog_posts set status = 'in_review', submitted_by = isolation_test.id('a_viewer') where id = v_post;
  update public.blog_posts set status = 'approved', decided_by = v_admin, decided_at = now() where id = v_post;
  select * into res from isolation_test.try('postgres', format(v_publish, v_a, v_admin, v_post, v_site, 2, v_data, '{}'::jsonb));
  perform isolation_test.record('blog', 'blog_live_publish', 'postgres', 'nor another version than the approved one', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array[
    format(v_publish, v_a, v_admin, v_post, v_site_b, 1, v_data, '{}'::jsonb),
    format(v_publish, v_b, v_admin, v_post, v_site_b, 1, v_data, '{}'::jsonb),
    format(v_publish, v_a, v_admin, v_post, v_wp, 1, v_data, '{}'::jsonb)
  ] loop
    select * into res from isolation_test.try('postgres', f);
    perform isolation_test.record('blog', 'blog_live_publish', 'postgres', 'nor on another workspace''s website, or a WordPress one', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  update public.organizations set status = 'suspended' where id = v_a;
  select * into res from isolation_test.try('postgres', format(v_publish, v_a, v_admin, v_post, v_site, 1, v_data, '{}'::jsonb));
  perform isolation_test.record('blog', 'blog_live_publish', 'postgres', 'nor while the workspace is suspended', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.organizations set status = 'active' where id = v_a;

  select * into res from isolation_test.try('postgres', format(v_publish, v_a, v_admin, v_post, v_site, 1, v_data, jsonb_build_object(v_asset, true)));
  perform isolation_test.record('blog', 'blog_live_publish', 'postgres', 'positive control: the approved version is shown, with an audit entry',
    res.state is null and exists (select 1 from public.blog_publications where post_id = v_post and site_id = v_site and remote_status = 'live' and version = 1 and published_by = v_admin)
    and exists (select 1 from public.audit_log where org_id = v_a and action = 'blog.published' and target_id = v_post::text), coalesce(res.msg, ''));

  v_read := public.blog_live_read(v_key2);
  perform isolation_test.record('blog', 'blog_live_read', 'postgres', 'the list holds that website''s posts, without their text',
    jsonb_array_length(v_read -> 'posts') = 1 and v_read -> 'posts' -> 0 ->> 'slug' = 'live-post' and (v_read -> 'posts' -> 0) ? 'title' and not (v_read -> 'posts' -> 0) ? 'html', v_read::text);
  perform isolation_test.record('blog', 'blog_live_read', 'postgres', 'another website''s key sees none of it',
    jsonb_array_length(public.blog_live_read(repeat('c', 64)) -> 'posts') = 0 and public.blog_live_read(repeat('c', 64), 'live-post') ->> 'post' is null);
  perform isolation_test.record('blog', 'blog_live_read', 'postgres', 'an unknown key gets nothing', public.blog_live_read(repeat('d', 64)) is null);
  perform isolation_test.record('blog', 'blog_live_read', 'postgres', 'it is noted when the website last read',
    (select last_read_at from public.blog_sites where id = v_site) is not null);

  -- editing does not change what is on the website until it is approved and sent again
  update public.blog_posts set excerpt = 'changed later' where id = v_post;
  perform isolation_test.record('blog', 'blog_live_read', 'postgres', 'an edited post keeps its approved copy on the website',
    public.blog_live_read(v_key2, 'live-post') -> 'post' ->> 'html' = '<p>approved words</p>' and (select status from public.blog_posts where id = v_post) = 'draft');

  insert into public.blog_posts (org_id, brand_id, title, slug, body, created_by, edited_by) values (v_a, v_brand, 'Second', 'second', '[{"type":"divider"}]', isolation_test.id('a_viewer'), isolation_test.id('a_viewer')) returning id into v_post2;
  update public.blog_posts set status = 'in_review', submitted_by = isolation_test.id('a_viewer') where id = v_post2;
  update public.blog_posts set status = 'approved', decided_by = v_admin, decided_at = now() where id = v_post2;
  select * into res from isolation_test.try('postgres', format(v_publish, v_a, v_admin, v_post2, v_site, 1, v_data, '{}'::jsonb));
  perform isolation_test.record('blog', 'blog_live_publish', 'postgres', 'the copy must carry the post''s own address name', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.blog_posts set slug = 'moved' where id = v_post;
  update public.blog_posts set slug = 'live-post' where id = v_post2;
  update public.blog_posts set status = 'in_review', submitted_by = isolation_test.id('a_viewer') where id = v_post2;
  update public.blog_posts set status = 'approved', decided_by = v_admin, decided_at = now() where id = v_post2;
  select * into res from isolation_test.try('postgres', format(v_publish, v_a, v_admin, v_post2, v_site, 2, v_data, '{}'::jsonb));
  perform isolation_test.record('blog', 'blog_live_publish', 'postgres', 'two posts cannot share an address on one website', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));

  v_path := public.blog_live_picture(v_site, v_asset);
  perform isolation_test.record('blog', 'blog_live_picture', 'postgres', 'positive control: a picture of a shown post', v_path like '%/blog/live.png', coalesce(v_path, 'null'));
  perform isolation_test.record('blog', 'blog_live_picture', 'postgres', 'not a picture that is in no shown post', public.blog_live_picture(v_site, v_asset2) is null);
  perform isolation_test.record('blog', 'blog_live_picture', 'postgres', 'nor through another website', public.blog_live_picture(v_site_b, v_asset) is null);

  perform isolation_test.record('blog', 'blog_live_remove', 'postgres', 'another workspace cannot take a post down', not public.blog_live_remove(v_b, v_admin, v_post, v_site));
  v_done := public.blog_live_remove(v_a, v_admin, v_post, v_site);
  perform isolation_test.record('blog', 'blog_live_remove', 'postgres', 'positive control: it is taken down, with its picture',
    v_done and jsonb_array_length(public.blog_live_read(v_key2) -> 'posts') = 0 and public.blog_live_picture(v_site, v_asset) is null
    and exists (select 1 from public.audit_log where org_id = v_a and action = 'blog.unpublished' and target_id = v_post::text));

  perform public.blog_live_publish(v_a, v_admin, v_post2, v_site, 2, 'https://c.example/blog/live-post', v_data, jsonb_build_object(v_asset, true));
  update public.organizations set status = 'deleted' where id = v_a;
  perform isolation_test.record('blog', 'blog_live_read', 'postgres', 'a deleted workspace shows nothing', public.blog_live_read(v_key2) is null and public.blog_live_picture(v_site, v_asset) is null);
  update public.organizations set status = 'active' where id = v_a;
  perform public.blog_site_disconnect(v_site, v_a);
  perform isolation_test.record('blog', 'blog_site_disconnect', 'postgres', 'disconnecting ends the key and the pictures',
    public.blog_live_read(v_key2) is null and public.blog_live_picture(v_site, v_asset) is null and (select key_hash from public.blog_sites where id = v_site) is null);
  delete from public.blog_posts where id in (v_post, v_post2);
  delete from public.blog_sites where id in (v_site, v_site_b);
  delete from public.media_assets where id in (v_asset, v_asset2);
end;
$$;

-- Team board: who may create, move, accept and delete tasks ------------------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b'); v_brand uuid := isolation_test.id('brand_a');
  v_owner uuid := isolation_test.id('a_owner'); v_admin uuid := isolation_test.id('a_admin'); v_viewer uuid := isolation_test.id('a_viewer');
  v_editor uuid := isolation_test.id('c_user'); v_reviewer uuid := isolation_test.id('d_user'); v_stranger uuid := isolation_test.id('b_owner');
  v_new text := 'select public.board_create_ticket(%L, %L, '''', ''task'', ''medium'', %L, %L, %L, %L, null)';
  v_move text := 'select public.board_move_ticket(%L, %L, null, %L)';
  v_t uuid; v_other uuid; v_self uuid; v_bt uuid; v_c uuid; v_att uuid; v_asset uuid; v_asset_b uuid; v_logo uuid;
  res record; v_row record; v_n int; f text;
begin
  -- a plan with room for the people below, and with the second-person rule
  update public.organizations set plan_id = 'agency', status = 'active' where id in (v_a, v_b);
  insert into public.memberships (org_id, user_id, role) values (v_a, v_editor, 'editor'), (v_a, v_reviewer, 'reviewer'), (v_a, v_viewer, 'viewer'), (v_a, v_admin, 'admin')
    on conflict (org_id, user_id) do update set role = excluded.role, status = 'active';
  delete from public.feature_access where org_id = v_a and feature = 'board';
  delete from public.notification_prefs where org_id = v_a;
  delete from public.notifications where org_id = v_a;

  foreach f in array array[
    'public.board_create_ticket(uuid,text,text,text,text,text,uuid,uuid,uuid,date,uuid,text,text,text,uuid,integer,date)', 'public.board_update_ticket(uuid,jsonb)',
    'public.board_move_ticket(uuid,text,double precision,text)', 'public.board_delete_ticket(uuid)', 'public.board_add_comment(uuid,text,uuid[],uuid)', 'public.board_add_version(uuid,text,text[],text[],boolean)', 'public.board_delete_version(uuid)', 'public.board_deliver_ticket(uuid,boolean)', 'public.board_link_creative(uuid,uuid)',
    'public.board_add_attachment(uuid,text,text,text)', 'public.board_remove_attachment(uuid)', 'public.board_people(uuid)'
  ] loop
    perform isolation_test.record('board', split_part(f, '(', 1), 'anon', 'signed-out visitors cannot execute', not has_function_privilege('anon', f, 'execute'));
  end loop;
  foreach f in array array[
    format('insert into public.tickets (org_id, number, title, position) values (%L, 99, ''x'', 1)', v_a),
    format('update public.tickets set status = ''done'' where org_id = %L', v_a),
    format('delete from public.ticket_activity where org_id = %L', v_a),
    format('update public.board_counters set last_number = 0 where org_id = %L', v_a)
  ] loop
    select * into res from isolation_test.try('a_owner', f);
    perform isolation_test.record('board', 'direct writes', 'a_owner', 'not even an owner can write here directly: ' || left(f, 28), res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;

  -- creating
  select * into res from isolation_test.try('c_user', format(v_new, v_a, 'Editor task', 'backlog', v_brand, v_editor, v_admin));
  select id into v_t from public.tickets where org_id = v_a and title = 'Editor task' and reporter_id = v_editor and number = 2;
  perform isolation_test.record('board', 'board_create_ticket', 'c_user', 'positive control: an editor raises their own task, numbered in turn', res.state is null and v_t is not null, coalesce(res.msg, 'not found'));
  select * into res from isolation_test.try('c_user', format(v_new, v_a, 'For someone else', 'backlog', null, v_admin, null));
  perform isolation_test.record('board', 'board_create_ticket', 'c_user', 'an editor cannot give work to someone else', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('d_user', format(v_new, v_a, 'View only', 'backlog', null, null, null));
  perform isolation_test.record('board', 'board_create_ticket', 'd_user', 'view access cannot create', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format(v_new, v_a, 'Intruder', 'backlog', null, null, null));
  perform isolation_test.record('board', 'board_create_ticket', 'b_owner', 'another workspace cannot create here', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array[
    format(v_new, v_a, 'x', 'backlog', null, v_stranger, null),
    format(v_new, v_a, 'x', 'backlog', null, null, v_stranger),
    format(v_new, v_a, 'x', 'backlog', null, v_reviewer, null),
    format(v_new, v_a, 'x', 'backlog', isolation_test.id('brand_b'), null, null),
    format(v_new, v_a, 'x', 'done', null, null, null)
  ] loop
    select * into res from isolation_test.try('a_owner', f);
    perform isolation_test.record('board', 'board_create_ticket', 'a_owner', 'refuses outsiders, people who cannot act, a foreign brand and "done" at once', res.state is not null, coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('a_owner', format(v_new, v_a, 'Owner gives work', 'backlog', null, v_editor, v_owner));
  select id into v_other from public.tickets where org_id = v_a and title = 'Owner gives work';
  perform isolation_test.record('board', 'board_create_ticket', 'a_owner', 'positive control: the person given work is told',
    res.state is null and exists (select 1 from public.notifications where org_id = v_a and user_id = v_editor and type = 'ticket_assigned'), coalesce(res.msg, 'no notice'));
  select * into res from isolation_test.try('a_owner', format(v_new, v_a, 'Not the editors', 'backlog', null, null, null));
  select id into v_self from public.tickets where org_id = v_a and title = 'Not the editors';

  -- reading
  perform isolation_test.record('board', 'tickets', 'b_owner', 'another workspace sees none of them', isolation_test.count_as('b_owner', format('select count(*) from public.tickets where org_id = %L', v_a)) = 0);
  perform isolation_test.record('board', 'tickets', 'd_user', 'view access sees the board', isolation_test.count_as('d_user', format('select count(*) from public.tickets where org_id = %L', v_a)) >= 3);
  insert into public.feature_access (org_id, user_id, feature, level) values (v_a, v_viewer, 'board', 'none');
  perform isolation_test.record('board', 'tickets', 'a_viewer', 'no board access sees nothing',
    isolation_test.count_as('a_viewer', format('select count(*) from public.tickets where org_id = %L', v_a)) = 0
    and isolation_test.count_as('a_viewer', format('select count(*) from public.ticket_comments where org_id = %L', v_a)) = 0);
  delete from public.feature_access where org_id = v_a and user_id = v_viewer and feature = 'board';

  -- moving and accepting
  select * into res from isolation_test.try('c_user', format(v_move, v_t, 'in_progress', null));
  perform isolation_test.record('board', 'board_move_ticket', 'c_user', 'positive control: the person doing it moves it',
    res.state is null and (select status from public.tickets where id = v_t) = 'in_progress', coalesce(res.msg, ''));
  select * into res from isolation_test.try('c_user', format(v_move, v_self, 'in_progress', null));
  perform isolation_test.record('board', 'board_move_ticket', 'c_user', 'an editor cannot move a task that is not theirs', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array['d_user', 'b_owner'] loop
    select * into res from isolation_test.try(f, format(v_move, v_t, 'on_hold', null));
    perform isolation_test.record('board', 'board_move_ticket', f, 'cannot move it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('c_user', format(v_move, v_t, 'done', null));
  perform isolation_test.record('board', 'board_move_ticket', 'c_user', 'the person doing it cannot mark it done', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('c_user', format(v_move, v_t, 'in_review', null));
  select status, submitted_at into v_row from public.tickets where id = v_t;
  perform isolation_test.record('board', 'board_move_ticket', 'c_user', 'submitting stamps the time and tells the reviewer',
    res.state is null and v_row.submitted_at is not null and exists (select 1 from public.notifications where org_id = v_a and user_id = v_admin and type = 'ticket_review'), coalesce(res.msg, v_row.status));
  select * into res from isolation_test.try('a_admin', format(v_move, v_t, 'in_progress', null));
  perform isolation_test.record('board', 'board_move_ticket', 'a_admin', 'sending back needs a reason', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format(v_move, v_t, 'in_progress', 'bigger logo'));
  perform isolation_test.record('board', 'board_move_ticket', 'a_admin', 'the reviewer sends it back with a reason',
    res.state is null and (select rejection_note from public.tickets where id = v_t) = 'bigger logo'
    and exists (select 1 from public.notifications where org_id = v_a and user_id = v_editor and type = 'ticket_decision'), coalesce(res.msg, ''));
  select * into res from isolation_test.try('c_user', format(v_move, v_t, 'in_review', null));
  perform isolation_test.record('board', 'board_move_ticket', 'c_user', 'submitting again clears the old reason', res.state is null and (select rejection_note from public.tickets where id = v_t) is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_admin', format(v_move, v_t, 'done', null));
  perform isolation_test.record('board', 'board_move_ticket', 'a_admin', 'positive control: the reviewer accepts it',
    res.state is null and (select status = 'done' and accepted_at is not null from public.tickets where id = v_t), coalesce(res.msg, ''));
  select * into res from isolation_test.try('c_user', format(v_move, v_t, 'in_progress', null));
  perform isolation_test.record('board', 'board_move_ticket', 'c_user', 'the person doing it cannot reopen it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- where the plan asks for a second person, nobody accepts their own work
  select * into res from isolation_test.try('a_admin', format(v_new, v_a, 'Admin self', 'in_progress', null, v_admin, v_admin));
  select id into v_bt from public.tickets where org_id = v_a and title = 'Admin self';
  select * into res from isolation_test.try('a_admin', format(v_move, v_bt, 'done', null));
  perform isolation_test.record('board', 'board_move_ticket', 'a_admin', 'not even an admin accepts their own work on this plan', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  update public.organizations set plan_id = 'starter' where id = v_a;
  select * into res from isolation_test.try('a_admin', format(v_move, v_bt, 'done', null));
  perform isolation_test.record('board', 'board_move_ticket', 'a_admin', 'positive control: a plan without that rule allows it', res.state is null, coalesce(res.msg, ''));
  update public.organizations set plan_id = 'agency' where id = v_a;

  -- editing
  select * into res from isolation_test.try('c_user', format('select public.board_update_ticket(%L, ''{"title":"New title","due_date":"2027-01-05"}'')', v_t));
  perform isolation_test.record('board', 'board_update_ticket', 'c_user', 'positive control: edits their own task',
    res.state is null and (select title = 'New title' and due_date = '2027-01-05' from public.tickets where id = v_t), coalesce(res.msg, ''));
  foreach f in array array['assignee_id', 'reviewer_id', 'reporter_id'] loop
    select * into res from isolation_test.try('c_user', format('select public.board_update_ticket(%L, jsonb_build_object(%L, %L::text))', v_t, f, v_editor));
    perform isolation_test.record('board', 'board_update_ticket', 'c_user', 'cannot change who is on it: ' || f, res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('c_user', format('select public.board_update_ticket(%L, ''{"title":"mine now"}'')', v_self));
  perform isolation_test.record('board', 'board_update_ticket', 'c_user', 'cannot edit a task that is not theirs', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.board_update_ticket(%L, ''{"status":"done"}'')', v_t));
  perform isolation_test.record('board', 'board_update_ticket', 'a_owner', 'status is not changed this way', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.board_update_ticket(%L, jsonb_build_object(''reviewer_id'', %L::text))', v_t, v_stranger));
  perform isolation_test.record('board', 'board_update_ticket', 'a_owner', 'an outsider cannot be made reviewer', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- comments
  select * into res from isolation_test.try('c_user', format('select public.board_add_comment(%L, ''look please @viewer'', array[%L]::uuid[])', v_t, v_viewer));
  perform isolation_test.record('board', 'board_add_comment', 'c_user', 'positive control: a comment with a mention',
    res.state is null and exists (select 1 from public.ticket_comments where ticket_id = v_t and author_id = v_editor)
    and exists (select 1 from public.notifications where org_id = v_a and user_id = v_viewer and type = 'mentioned'), coalesce(res.msg, ''));
  select * into res from isolation_test.try('c_user', format('select public.board_add_comment(%L, ''hi'', array[%L]::uuid[])', v_t, v_stranger));
  perform isolation_test.record('board', 'board_add_comment', 'c_user', 'cannot mention someone outside the workspace', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array['d_user', 'b_owner'] loop
    select * into res from isolation_test.try(f, format('select public.board_add_comment(%L, ''hi'', array[]::uuid[])', v_t));
    perform isolation_test.record('board', 'board_add_comment', f, 'cannot comment', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;

  -- files and links
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes, created_by)
    values (v_a, v_brand, 'org/' || v_a || '/brand/' || v_brand || '/ticket-file/brief.pdf', 'ticket-file', 'application/pdf', 100, v_editor) returning id into v_asset;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes, created_by)
    values (v_b, isolation_test.id('brand_b'), 'org/' || v_b || '/brand/b/ticket-file/theirs.pdf', 'ticket-file', 'application/pdf', 100, v_stranger) returning id into v_asset_b;
  insert into public.media_assets (org_id, brand_id, path, kind, content_type, size_bytes, created_by)
    values (v_a, v_brand, 'org/' || v_a || '/brand/' || v_brand || '/logo/logo.png', 'logo', 'image/png', 100, v_owner) returning id into v_logo;
  select * into res from isolation_test.try('a_admin', format('select public.board_add_attachment(%L, ''The brief'', %L, null)', v_t, 'org/' || v_a || '/brand/' || v_brand || '/ticket-file/brief.pdf'));
  select id into v_att from public.ticket_attachments where ticket_id = v_t and name = 'The brief' and content_type = 'application/pdf' and uploaded_by = v_admin;
  perform isolation_test.record('board', 'board_add_attachment', 'a_admin', 'positive control: a checked file of this workspace', res.state is null and v_att is not null, coalesce(res.msg, 'not found'));
  foreach f in array array[
    format('select public.board_add_attachment(%L, ''x'', %L, null)', v_t, 'org/' || v_b || '/brand/b/ticket-file/theirs.pdf'),
    format('select public.board_add_attachment(%L, ''x'', %L, null)', v_t, 'org/' || v_a || '/brand/' || v_brand || '/logo/logo.png'),
    format('select public.board_add_attachment(%L, ''x'', null, ''http://example.com'')', v_t),
    format('select public.board_add_attachment(%L, ''x'', null, ''javascript:alert(1)'')', v_t)
  ] loop
    select * into res from isolation_test.try('c_user', f);
    perform isolation_test.record('board', 'board_add_attachment', 'c_user', 'refuses another workspace''s file, other kinds of file and unsafe links', res.state is not null, coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('c_user', format('select public.board_add_attachment(%L, ''Doc'', null, ''https://docs.example.com/a'')', v_t));
  perform isolation_test.record('board', 'board_add_attachment', 'c_user', 'positive control: an https link', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('c_user', format('select public.board_remove_attachment(%L)', v_att));
  perform isolation_test.record('board', 'board_remove_attachment', 'c_user', 'cannot remove someone else''s file', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format('select public.board_remove_attachment(%L)', v_att));
  perform isolation_test.record('board', 'board_remove_attachment', 'a_owner', 'positive control: full access removes it', res.state is null and not exists (select 1 from public.ticket_attachments where id = v_att), coalesce(res.msg, ''));

  -- people
  perform isolation_test.record('board', 'board_people', 'c_user', 'lists this workspace''s people with what they may do',
    isolation_test.count_as('c_user', format('select count(*) from public.board_people(%L) where user_id = %L and level = 2', v_a, v_editor)) = 1
    and isolation_test.count_as('c_user', format('select count(*) from public.board_people(%L) where user_id = %L', v_a, v_stranger)) = 0);
  perform isolation_test.record('board', 'board_people', 'b_owner', 'another workspace gets nobody', isolation_test.count_as('b_owner', format('select count(*) from public.board_people(%L)', v_a)) = 0);

  -- deleting, and a locked workspace
  select * into res from isolation_test.try('c_user', format('select public.board_delete_ticket(%L)', v_t));
  perform isolation_test.record('board', 'board_delete_ticket', 'c_user', 'only full access deletes', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.board_delete_ticket(%L)', v_t));
  perform isolation_test.record('board', 'board_delete_ticket', 'b_owner', 'another workspace cannot delete it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('select public.board_delete_ticket(%L)', v_t));
  perform isolation_test.record('board', 'board_delete_ticket', 'a_admin', 'positive control: it goes with its comments, history and files',
    res.state is null and not exists (select 1 from public.ticket_comments where ticket_id = v_t) and not exists (select 1 from public.ticket_attachments where ticket_id = v_t), coalesce(res.msg, ''));
  update public.organizations set status = 'suspended' where id = v_a;
  select * into res from isolation_test.try('a_owner', format(v_new, v_a, 'While suspended', 'backlog', null, null, null));
  perform isolation_test.record('board', 'board_create_ticket', 'a_owner', 'a suspended workspace cannot create', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  update public.organizations set status = 'active' where id = v_a;
  delete from public.media_assets where id in (v_asset, v_asset_b, v_logo);
end;
$$;

-- AI insights: read with analytics access only, written by the server only ----------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_brand uuid := isolation_test.id('brand_a'); v_viewer uuid := isolation_test.id('a_viewer');
  res record; v_job uuid; v_n int; f text;
begin
  update public.organizations set plan_id = 'agency', status = 'active' where id = v_a;
  insert into public.memberships (org_id, user_id, role) values (v_a, v_viewer, 'viewer') on conflict (org_id, user_id) do update set role = 'viewer', status = 'active';
  delete from public.feature_access where org_id = v_a and user_id = v_viewer and feature = 'analytics';
  perform isolation_test.record('insights', 'analytics_insights', 'a_viewer', 'positive control: someone who may see analytics reads them',
    isolation_test.count_as('a_viewer', format('select count(*) from public.analytics_insights where org_id = %L', v_a)) = 1);
  insert into public.feature_access (org_id, user_id, feature, level) values (v_a, v_viewer, 'analytics', 'none');
  perform isolation_test.record('insights', 'analytics_insights', 'a_viewer', 'no analytics access sees none',
    isolation_test.count_as('a_viewer', format('select count(*) from public.analytics_insights where org_id = %L', v_a)) = 0);
  delete from public.feature_access where org_id = v_a and user_id = v_viewer and feature = 'analytics';
  perform isolation_test.record('insights', 'analytics_insights', 'b_owner', 'another workspace sees none',
    isolation_test.count_as('b_owner', format('select count(*) from public.analytics_insights where org_id = %L', v_a)) = 0);
  foreach f in array array[
    format('insert into public.analytics_insights (org_id, brand_id, posts_analyzed, period_from, period_to, content) values (%L, %L, 1, now(), now(), ''{}'')', v_a, v_brand),
    format('update public.analytics_insights set content = ''{}'' where org_id = %L', v_a),
    format('delete from public.analytics_insights where org_id = %L', v_a)
  ] loop
    select * into res from isolation_test.try('a_owner', f);
    perform isolation_test.record('insights', 'analytics_insights', 'a_owner', 'not even an owner writes here: ' || left(f, 20), res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('postgres', format('insert into public.analytics_insights (org_id, brand_id, posts_analyzed, period_from, period_to, content) values (%L, %L, 1, now(), now(), ''{}'')', v_a, isolation_test.id('brand_b')));
  perform isolation_test.record('insights', 'analytics_insights', 'postgres', 'the brand of another workspace is refused', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  insert into public.jobs (org_id, brand_id, kind, input_ref) values (v_a, v_brand, 'analytics.insights', '{}') returning id into v_job;
  insert into public.analytics_insights (org_id, brand_id, job_id, posts_analyzed, period_from, period_to, content) values (v_a, v_brand, v_job, 10, now(), now(), '{}');
  select * into res from isolation_test.try('postgres', format('insert into public.analytics_insights (org_id, brand_id, job_id, posts_analyzed, period_from, period_to, content) values (%L, %L, %L, 10, now(), now(), ''{}'')', v_a, v_brand, v_job));
  perform isolation_test.record('insights', 'analytics_insights', 'postgres', 'one job leaves one result', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));
  delete from public.analytics_insights where job_id = v_job;
end;
$$;

-- Everyone who comments is listed; only matching comments get a message ----------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_brand uuid := isolation_test.id('brand_a'); v_acct uuid := isolation_test.id('acct_a');
  v_post uuid; v_auto uuid; v_lead uuid; v_row record; res record; v_n int; f text;
  v_seen text := 'select public.record_seen_comment(%L, %L, %L, ''person-9'', ''sam'', ''love this'', now())';
begin
  update public.organizations set plan_id = 'agency', status = 'active' where id = v_a;
  update public.social_accounts set status = 'active' where id = v_acct;
  foreach f in array array['public.record_seen_comment(uuid,text,text,text,text,text,timestamptz)'] loop
    perform isolation_test.record('leads', 'record_seen_comment', 'authenticated', 'cannot execute, the server can',
      not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and has_function_privilege('service_role', f, 'execute'));
  end loop;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_acct, 'lead post', 'published', 'lead-media-1', now()) returning id into v_post;

  perform public.record_seen_comment(v_acct, 'lead-media-1', 'seen-1', 'person-9', 'sam', 'love this', now());
  select * into v_row from public.leads where org_id = v_a and provider_comment_id = 'seen-1';
  perform isolation_test.record('leads', 'record_seen_comment', 'postgres', 'a comment with no keyword is listed, with no message to send',
    v_row.dm_status = 'none' and v_row.matched_keyword is null and v_row.scheduled_post_id = v_post and v_row.automation_id is null, coalesce(v_row.dm_status, 'missing'));
  perform public.record_seen_comment(v_acct, 'lead-media-1', 'seen-1', 'person-9', 'sam', 'love this', now());
  select count(*) into v_n from public.leads where org_id = v_a and provider_comment_id = 'seen-1';
  perform isolation_test.record('leads', 'record_seen_comment', 'postgres', 'once, however often it is read', v_n = 1, 'rows=' || v_n);
  perform public.record_seen_comment(v_acct, 'someone-elses-media', 'seen-2', 'person-9', 'sam', 'hi', now());
  select count(*) into v_n from public.leads where provider_comment_id = 'seen-2';
  perform isolation_test.record('leads', 'record_seen_comment', 'postgres', 'only on posts published from here', v_n = 0, 'rows=' || v_n);
  select count(*) into v_n from public.claim_pending_leads(100) c join public.leads l on l.id = c.lead_id where l.provider_comment_id = 'seen-1';
  perform isolation_test.record('leads', 'claim_pending_leads', 'postgres', 'nothing is ever sent for it', v_n = 0, 'claimed=' || v_n);

  -- an automation added later picks the comment up, once
  insert into public.comment_automations (org_id, scheduled_post_id, keywords, message) values (v_a, v_post, array['love'], 'Thanks') returning id into v_auto;
  v_lead := public.record_comment(v_auto, 'seen-1', 'person-9', 'sam', 'love this', 'love', now());
  select * into v_row from public.leads where id = v_lead;
  perform isolation_test.record('leads', 'record_comment', 'postgres', 'a listed comment that now matches waits for its message',
    v_row.dm_status = 'pending' and v_row.matched_keyword = 'love' and v_row.automation_id = v_auto, coalesce(v_row.dm_status, 'missing'));
  perform isolation_test.record('leads', 'record_comment', 'postgres', 'and only once', public.record_comment(v_auto, 'seen-1', 'person-9', 'sam', 'love this', 'love', now()) is null);
  delete from public.leads where id = v_lead;
  perform public.record_seen_comment(v_acct, 'lead-media-1', 'seen-1', 'person-9', 'sam', 'love this', now());
  select count(*) into v_n from public.leads where org_id = v_a and provider_comment_id = 'seen-1';
  perform isolation_test.record('leads', 'record_seen_comment', 'postgres', 'a deleted lead does not come back once messaged', v_n = 0, 'rows=' || v_n);
  select * into res from isolation_test.try('postgres', format('insert into public.leads (org_id, brand_id, social_account_id, provider_post_id, provider_comment_id, commenter_id, commenter_username, comment_text, commented_at, dm_status) values (%L, %L, %L, ''p'', ''bad-1'', ''1'', ''x'', ''y'', now(), ''pending'')', v_a, v_brand, v_acct));
  perform isolation_test.record('leads', 'leads', 'postgres', 'a message cannot be waiting without a keyword', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));

  -- reading comments by itself every quarter of an hour, for switched-on automations on recent posts
  update public.comment_automations set sync_requested_at = null, sync_started_at = null, sync_tried_at = null, synced_at = null where id = v_auto;
  select count(*) into v_n from public.claim_comment_syncs(100) c where c.automation_id = v_auto;
  perform isolation_test.record('leads', 'claim_comment_syncs', 'postgres', 'a switched-on automation is read without anyone asking', v_n = 1, 'claimed=' || v_n);
  perform public.finish_comment_sync(v_auto, 'Meta refused permission.');
  select count(*) into v_n from public.claim_comment_syncs(100) c where c.automation_id = v_auto;
  perform isolation_test.record('leads', 'claim_comment_syncs', 'postgres', 'a failure is not retried every minute', v_n = 0, 'claimed=' || v_n);
  update public.comment_automations set sync_tried_at = now() - interval '16 minutes' where id = v_auto;
  select count(*) into v_n from public.claim_comment_syncs(100) c where c.automation_id = v_auto;
  perform isolation_test.record('leads', 'claim_comment_syncs', 'postgres', 'but is tried again after a quarter of an hour', v_n = 1, 'claimed=' || v_n);
  update public.scheduled_posts set published_at = now() - interval '40 days' where id = v_post;
  update public.comment_automations set sync_started_at = null, sync_tried_at = now() - interval '1 hour' where id = v_auto;
  select count(*) into v_n from public.claim_comment_syncs(100) c where c.automation_id = v_auto;
  perform isolation_test.record('leads', 'claim_comment_syncs', 'postgres', 'an old post is only read when someone asks', v_n = 0, 'claimed=' || v_n);
  delete from public.scheduled_posts where id = v_post;
end;
$$;

-- Settings: pausing a workspace, renaming it, and watching a post published elsewhere ---------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b');
  v_brand uuid := isolation_test.id('brand_a'); v_acct uuid := isolation_test.id('acct_a');
  res record; v_n int; v_post uuid; v_due uuid; v_auto uuid; v_lead uuid; v_job uuid; v_row record; v_ok boolean; f text;
  v_pause text := 'select public.set_workspace_pause(%L, %L, %L)';
begin
  update public.organizations set plan_id = 'agency', status = 'active' where id = v_a;
  update public.social_accounts set status = 'active' where id = v_acct;
  insert into public.memberships (org_id, user_id, role, status) values (v_a, isolation_test.id('d_user'), 'editor', 'active')
    on conflict (org_id, user_id) do update set role = 'editor', status = 'active';

  select * into res from isolation_test.try('d_user', format(v_pause, v_a, 'ai', true));
  perform isolation_test.record('settings', 'set_workspace_pause', 'editor', 'cannot pause', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format(v_pause, v_a, 'publishing', true));
  perform isolation_test.record('settings', 'set_workspace_pause', 'outsider', 'cannot pause another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format('update public.organizations set ai_paused = true where id = %L', v_a));
  perform isolation_test.record('settings', 'organizations', 'admin', 'cannot write the switch directly', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_admin', format(v_pause, v_a, 'everything', true));
  perform isolation_test.record('settings', 'set_workspace_pause', 'admin', 'only the two switches exist', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array['public.track_instagram_post(uuid,uuid,uuid,text,text,text,text[],boolean,text,text,text)', 'public.credits_reserve(uuid,uuid,uuid,int,text)'] loop
    perform isolation_test.record('settings', f, 'authenticated', 'cannot execute, the server can',
      not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and has_function_privilege('service_role', f, 'execute'));
  end loop;

  -- AI spending
  select * into res from isolation_test.try('a_admin', format(v_pause, v_a, 'ai', true));
  select ai_paused into v_ok from public.organizations where id = v_a;
  perform isolation_test.record('settings', 'set_workspace_pause', 'admin', 'can pause AI spending', res.state is null and v_ok, coalesce(res.msg, ''));
  select count(*) into v_n from public.audit_log where org_id = v_a and action = 'workspace.ai_paused' and actor_id = isolation_test.id('a_admin');
  perform isolation_test.record('settings', 'audit_log', 'admin', 'and it is written down', v_n = 1, 'rows=' || v_n);
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_a, 'grant', 500, 'settings-test');
  insert into public.jobs (org_id, brand_id, kind, status) values (v_a, v_brand, 'ai.text', 'queued') returning id into v_job;
  select * into res from isolation_test.try('postgres', format('select public.credits_reserve(%L, null, %L, 5)', v_a, v_job));
  perform isolation_test.record('settings', 'credits_reserve', 'postgres', 'nothing is spent while paused', res.msg like 'AI_PAUSED%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', format(v_pause, v_a, 'ai', false));
  select * into res from isolation_test.try('postgres', format('select public.credits_reserve(%L, null, %L, 5)', v_a, v_job));
  perform isolation_test.record('settings', 'credits_reserve', 'postgres', 'and again once resumed', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_owner', format(v_pause, v_a, 'ai', true));
  select * into res from isolation_test.try('postgres', format('select public.credits_reserve(%L, null, %L, 5)', v_a, v_job));
  perform isolation_test.record('settings', 'credits_reserve', 'postgres', 'work already paid for still finishes', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_owner', format(v_pause, v_a, 'ai', false));

  -- Publishing (on a plan where a typed post needs no approval)
  update public.organizations set plan_id = 'starter' where id = v_a;
  select * into res from isolation_test.try('a_owner', format(v_pause, v_a, 'publishing', true));
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for)
    values (v_a, v_brand, v_acct, 'due while paused', 'draft', null) returning id into v_due;
  update public.scheduled_posts set status = 'scheduled', scheduled_for = now() - interval '1 minute' where id = v_due;
  select count(*) into v_n from public.claim_due_posts(100) c where c.id = v_due;
  select status, last_error_code into v_row from public.scheduled_posts where id = v_due;
  perform isolation_test.record('settings', 'claim_due_posts', 'postgres', 'a post due while paused is not sent, and says why',
    v_n = 0 and v_row.status = 'failed' and v_row.last_error_code = 'PUBLISHING_PAUSED', coalesce(v_row.status, 'missing') || ' ' || coalesce(v_row.last_error_code, ''));

  update public.organizations set plan_id = 'agency' where id = v_a;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, provider_post_id, published_at)
    values (v_a, v_brand, v_acct, 'settings post', 'published', 'settings-media-1', now()) returning id into v_post;
  insert into public.comment_automations (org_id, scheduled_post_id, keywords, message) values (v_a, v_post, array['guide'], 'Here') returning id into v_auto;
  v_lead := public.record_comment(v_auto, 'paused-1', 'person-1', 'ana', 'guide', 'guide', now());
  select count(*) into v_n from public.claim_pending_leads(100) c where c.lead_id = v_lead;
  select dm_status into v_row from public.leads where id = v_lead;
  perform isolation_test.record('settings', 'claim_pending_leads', 'postgres', 'messages wait while paused', v_n = 0 and v_row.dm_status = 'pending', 'claimed=' || v_n);
  select * into res from isolation_test.try('a_owner', format(v_pause, v_a, 'publishing', false));
  select count(*) into v_n from public.claim_pending_leads(100) c where c.lead_id = v_lead;
  perform isolation_test.record('settings', 'claim_pending_leads', 'postgres', 'and go out once resumed', v_n = 1, 'claimed=' || v_n);
  delete from public.scheduled_posts where id = v_due;

  -- Websites
  insert into public.blog_posts (org_id, brand_id, title, slug) values (v_a, v_brand, 'Settings blog', 'settings-blog');
  perform public.blog_site_save(v_a, v_brand, null, 'wordpress', 'https://settings.example', 'Settings site',
    'https://settings.example/wp-json/', 'https://settings.example/wp-admin/', 'Maya', 'maya', 'settings-test-pass');
  insert into public.blog_publications (org_id, brand_id, post_id, site_id)
    select b.org_id, b.brand_id, b.id, w.id from public.blog_posts b join public.blog_sites w on w.brand_id = b.brand_id and w.url = 'https://settings.example'
     where b.org_id = v_a and b.slug = 'settings-blog'
    returning id into v_due;
  select * into res from isolation_test.try('a_owner', format(v_pause, v_a, 'publishing', true));
  select * into res from isolation_test.try('postgres', format('update public.blog_publications set sending_job = %L where id = %L', v_job, v_due));
  perform isolation_test.record('settings', 'blog_publications', 'postgres', 'nothing new goes to a website while paused', v_due is not null and res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('update public.blog_publications set live = null where id = %L', v_due));
  perform isolation_test.record('settings', 'blog_publications', 'postgres', 'but a post can still be taken off', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_owner', format(v_pause, v_a, 'publishing', false));
  select * into res from isolation_test.try('postgres', format('update public.blog_publications set sending_job = %L where id = %L', v_job, v_due));
  perform isolation_test.record('settings', 'blog_publications', 'postgres', 'and sends again once resumed', res.state is null, coalesce(res.msg, ''));

  -- Renaming
  select * into res from isolation_test.try('a_admin', format('update public.organizations set name = %L where id = %L', 'Renamed Co', v_a));
  select count(*) into v_n from public.audit_log where org_id = v_a and action = 'workspace.renamed' and actor_id = isolation_test.id('a_admin');
  perform isolation_test.record('settings', 'organizations', 'admin', 'can rename, and it is written down', res.rows_affected = 1 and v_n = 1, coalesce(res.msg, 'rows=' || v_n));
  select * into res from isolation_test.try('d_user', format('update public.organizations set name = %L where id = %L', 'Nope', v_a));
  perform isolation_test.record('settings', 'organizations', 'editor', 'cannot rename', coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));

  -- A post published elsewhere
  select * into res from isolation_test.try('a_owner', format('insert into public.comment_automations (org_id, keywords, message) values (%L, array[''x''], ''y'')', v_a));
  perform isolation_test.record('settings', 'comment_automations', 'owner', 'cannot add one with no post', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.track_instagram_post(%L, null, %L, ''ext-1'', ''https://www.instagram.com/p/abc/'', ''x'', array[''a''], true, ''m'', null, null)', v_b, v_acct));
  perform isolation_test.record('settings', 'track_instagram_post', 'postgres', 'not with another workspace''s account', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  v_auto := public.track_instagram_post(v_a, isolation_test.id('a_owner'), v_acct, 'ext-1', 'https://www.instagram.com/p/abc/', 'An older reel', array['link'], true, 'Here you go', null, null);
  select * into v_row from public.comment_automations where id = v_auto;
  perform isolation_test.record('settings', 'track_instagram_post', 'postgres', 'is kept with its link and account',
    v_row.scheduled_post_id is null and v_row.brand_id = v_brand and v_row.post_url like '%/abc/' and v_row.enabled, coalesce(v_row.post_url, 'missing'));
  perform isolation_test.record('settings', 'track_instagram_post', 'postgres', 'a second time changes the same one',
    public.track_instagram_post(v_a, null, v_acct, 'ext-1', 'https://www.instagram.com/p/abc/', 'x', array['more'], true, 'New', null, null) = v_auto);
  v_ok := public.record_seen_comment(v_acct, 'ext-1', 'ext-c-1', 'person-2', 'bo', 'nice', now());
  select count(*) into v_n from public.leads where org_id = v_a and provider_comment_id = 'ext-c-1' and scheduled_post_id is null;
  perform isolation_test.record('settings', 'record_seen_comment', 'postgres', 'its comments are listed', v_ok and v_n = 1, 'rows=' || v_n);
  update public.comment_automations set sync_requested_at = null, sync_started_at = null, sync_tried_at = null, synced_at = null where id = v_auto;
  select count(*) into v_n from public.claim_comment_syncs(100) c where c.automation_id = v_auto;
  perform isolation_test.record('settings', 'claim_comment_syncs', 'postgres', 'and read by itself', v_n = 1, 'claimed=' || v_n);
  v_auto := public.track_instagram_post(v_a, null, v_acct, 'settings-media-1', 'https://www.instagram.com/p/def/', 'x', array['b'], true, 'm', null, null);
  select * into v_row from public.comment_automations where id = v_auto;
  perform isolation_test.record('settings', 'track_instagram_post', 'postgres', 'a post published from here is linked to it',
    v_row.scheduled_post_id = v_post and v_row.post_url is null, coalesce(v_row.post_url, ''));
  perform isolation_test.record('settings', 'comment_automations', 'outsider', 'another workspace sees none of it',
    isolation_test.count_as('b_owner', format('select count(*) from public.comment_automations where org_id = %L', v_a)) = 0);

  delete from public.comment_automations where org_id = v_a and provider_post_id = 'ext-1';
  delete from public.blog_posts where org_id = v_a and slug = 'settings-blog';
  delete from public.blog_sites where org_id = v_a and url = 'https://settings.example';
  delete from public.scheduled_posts where id = v_post;
end;
$$;

-- Channels: owners and admins hear about a login that stopped working --------------------------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_brand uuid := isolation_test.id('brand_a');
  v_acct uuid; v_before int; v_n int; v_row record;
  v_told text := 'select count(*) from public.notifications where org_id = %L and type = ''channel_needs_reconnect'' and user_id = %L';
begin
  update public.organizations set plan_id = 'agency', status = 'active' where id = v_a;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_a, v_brand, 'fake', 'alerts-x', 'x', 'Alerts X') returning id into v_acct;
  execute format(v_told, v_a, isolation_test.id('a_owner')) into v_before;

  update public.social_accounts set status = 'needs_reconnect' where id = v_acct;
  execute format(v_told, v_a, isolation_test.id('a_owner')) into v_n;
  perform isolation_test.record('channels', 'notifications', 'postgres', 'the owner is told about a broken login with no automations', v_n = v_before + 1, 'new=' || (v_n - v_before));
  select * into v_row from public.notifications where org_id = v_a and type = 'channel_needs_reconnect' and title like 'Reconnect Alerts X%' limit 1;
  perform isolation_test.record('channels', 'notifications', 'postgres', 'it names the channel and opens Channels', v_row.link = '/settings/channels', coalesce(v_row.link, 'missing'));
  select count(*) into v_n from public.notifications where org_id = v_a and title like 'Reconnect Alerts X%' and user_id = isolation_test.id('a_viewer');
  perform isolation_test.record('channels', 'notifications', 'postgres', 'viewers are not', v_n = 0, 'rows=' || v_n);

  execute format(v_told, v_a, isolation_test.id('a_owner')) into v_before;
  update public.social_accounts set status = 'needs_reconnect', last_checked_at = now() where id = v_acct;
  execute format(v_told, v_a, isolation_test.id('a_owner')) into v_n;
  perform isolation_test.record('channels', 'notifications', 'postgres', 'once, not at every check', v_n = v_before, 'new=' || (v_n - v_before));

  update public.social_accounts set status = 'active' where id = v_acct;
  update public.social_accounts set status = 'disconnected' where id = v_acct;
  execute format(v_told, v_a, isolation_test.id('a_owner')) into v_n;
  perform isolation_test.record('channels', 'notifications', 'postgres', 'disconnecting on purpose tells nobody', v_n = v_before, 'new=' || (v_n - v_before));
  delete from public.social_accounts where id = v_acct;
end;
$$;

-- Team: "last active" is marked by the person, for themselves, in this workspace only ----------------------------------
do $$
declare
  v_a uuid := isolation_test.id('org_a'); res record; v_n int; v_at timestamptz; f text := 'public.touch_membership(uuid)';
begin
  update public.memberships set last_active_at = null where org_id = v_a;
  perform isolation_test.record('team', 'touch_membership', 'anon', 'cannot execute', not has_function_privilege('anon', f, 'execute'));
  select * into res from isolation_test.try('a_admin', format('select public.touch_membership(%L)', v_a));
  select last_active_at into v_at from public.memberships where org_id = v_a and user_id = isolation_test.id('a_admin');
  perform isolation_test.record('team', 'touch_membership', 'admin', 'marks themselves', res.state is null and v_at is not null, coalesce(res.msg, ''));
  select count(*) into v_n from public.memberships where org_id = v_a and last_active_at is not null and user_id <> isolation_test.id('a_admin');
  perform isolation_test.record('team', 'touch_membership', 'admin', 'and nobody else', v_n = 0, 'rows=' || v_n);
  update public.memberships set last_active_at = now() - interval '5 minutes' where org_id = v_a and user_id = isolation_test.id('a_admin');
  select * into res from isolation_test.try('a_admin', format('select public.touch_membership(%L)', v_a));
  select last_active_at into v_at from public.memberships where org_id = v_a and user_id = isolation_test.id('a_admin');
  perform isolation_test.record('team', 'touch_membership', 'admin', 'not rewritten within 15 minutes', v_at < now() - interval '4 minutes');
  select * into res from isolation_test.try('b_owner', format('select public.touch_membership(%L)', v_a));
  select count(*) into v_n from public.memberships where org_id = v_a and user_id = isolation_test.id('b_owner');
  perform isolation_test.record('team', 'touch_membership', 'outsider', 'changes nothing in another workspace', v_n = 0, 'rows=' || v_n);
end;
$$;

-- Platform screen: the worker's heartbeat is written by the server only; people get the time and nothing else ----------
do $$
declare
  v_who text;
  res record; v_at timestamptz; v_n int; f text;
begin
  delete from public.system_heartbeats;
  perform isolation_test.record('platform', 'worker_heartbeat', 'authenticated', 'cannot execute, the server can',
    not has_function_privilege('authenticated', 'public.worker_heartbeat(text[])', 'execute') and not has_function_privilege('anon', 'public.worker_heartbeat(text[])', 'execute')
    and has_function_privilege('service_role', 'public.worker_heartbeat(text[])', 'execute'));
  perform isolation_test.record('platform', 'worker_last_seen', 'anon', 'cannot execute', not has_function_privilege('anon', 'public.worker_last_seen()', 'execute'));
  perform public.worker_heartbeat();
  perform public.worker_heartbeat();
  select count(*) into v_n from public.system_heartbeats;
  perform isolation_test.record('platform', 'worker_heartbeat', 'postgres', 'one row, however often', v_n = 1, 'rows=' || v_n);
  -- which AIs the worker can reach: names only, told by the server, read by anyone signed in
  perform isolation_test.record('platform', 'worker_ai_makers', 'a_viewer', 'a worker that says nothing offers nothing', isolation_test.count_as('a_viewer', 'select cardinality(public.worker_ai_makers())') = 0);
  perform public.worker_heartbeat(array['openai', 'anthropic']);
  perform isolation_test.record('platform', 'worker_ai_makers', 'a_viewer', 'reads the names', isolation_test.count_as('a_viewer', 'select (public.worker_ai_makers() = array[''openai'', ''anthropic''])::int') = 1);
  perform isolation_test.record('platform', 'worker_ai_makers', 'anon', 'cannot execute', not has_function_privilege('anon', 'public.worker_ai_makers()', 'execute'));
  select * into res from isolation_test.try('postgres', 'select public.worker_heartbeat(array[''sk-a-key''])');
  perform isolation_test.record('platform', 'worker_heartbeat', 'postgres', 'nothing but a known name is kept', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));
  perform public.worker_heartbeat();
  perform isolation_test.record('platform', 'worker_ai_makers', 'a_viewer', 'a key taken away takes the choice away', isolation_test.count_as('a_viewer', 'select cardinality(public.worker_ai_makers())') = 0);
  foreach v_who in array array['a_owner', 'anon'] loop
    select * into res from isolation_test.try(v_who, 'select public.worker_heartbeat(array[''google''])');
    perform isolation_test.record('platform', 'worker_heartbeat', v_who, 'cannot claim an AI is there', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try(v_who, 'update public.strategies set ai_model = ''mine''');
    perform isolation_test.record('platform', 'strategies.ai_model', v_who, 'who wrote it is the server''s to say', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('a_owner', 'do $x$ begin if public.worker_last_seen() is null then raise exception ''no time''; end if; end $x$');
  perform isolation_test.record('platform', 'worker_last_seen', 'owner', 'reads the time', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('a_owner', 'select * from public.system_heartbeats');
  perform isolation_test.record('platform', 'system_heartbeats', 'owner', 'cannot read the table', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('a_owner', 'update public.system_heartbeats set beat_at = now() - interval ''1 day''');
  perform isolation_test.record('platform', 'system_heartbeats', 'owner', 'cannot write it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
end;
$$;

-- Workspace data: export, scheduled deletion ------------------------------------------
do $$
declare
  v_o uuid; v_brand uuid; v_acct uuid; v_post uuid; v_late uuid; v_job uuid; v_when timestamptz; v_n int; res record;
  v_status text; v_reason text; v_key text; v_total bigint; v_rows_n int; v_ok boolean; v_tbl text;
begin
  insert into public.organizations (name, slug, created_by) values ('Workspace Data', 'iso-wd', isolation_test.id('a_owner')) returning id into v_o;
  insert into public.memberships (org_id, user_id, role) values
    (v_o, isolation_test.id('a_owner'), 'owner'), (v_o, isolation_test.id('a_admin'), 'admin'), (v_o, isolation_test.id('a_viewer'), 'viewer');
  insert into public.brands (org_id, name) values (v_o, 'WD brand') returning id into v_brand;
  insert into public.social_accounts (org_id, brand_id, provider, provider_account_id, platform, display_name)
    values (v_o, v_brand, 'fake', 'acct-wd', 'instagram', 'WD IG') returning id into v_acct;

  -- status and the deletion dates are not writable from a browser -------------------------------------------------
  select * into res from isolation_test.try('a_owner', format('update public.organizations set status = ''suspended'' where id = %L', v_o));
  perform isolation_test.record('workspace', 'organizations', 'a_owner', 'an owner cannot write status directly', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_admin', format('update public.organizations set status = ''deleted'' where id = %L', v_o));
  perform isolation_test.record('workspace', 'organizations', 'a_admin', 'an admin cannot write status directly', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('update public.organizations set deletion_scheduled_for = null where id = %L', v_o));
  perform isolation_test.record('workspace', 'organizations', 'a_owner', 'an owner cannot write the deletion date directly', res.state = '42501', coalesce(res.state, 'ALLOWED'));

  -- export: who may ask ----------------------------------------------------------------------------------------
  select * into res from isolation_test.try('a_viewer', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_viewer', 'a viewer cannot export', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('b_owner', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'b_owner', 'another workspace cannot export it', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('anon', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'anon', 'signed-out callers cannot export', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_admin', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_admin', 'an admin can export', res.state is null, coalesce(res.msg, 'ok'));
  select count(*) into v_n from public.jobs where org_id = v_o and kind = 'data.export' and status = 'queued' and created_by = isolation_test.id('a_admin');
  perform isolation_test.record('workspace', 'jobs', 'a_admin', 'the export is a queued job', v_n = 1, 'jobs=' || v_n);
  select count(*) into v_n from public.audit_log where org_id = v_o and action = 'data.export_requested';
  perform isolation_test.record('workspace', 'audit_log', 'a_admin', 'asking for an export is audited', v_n = 1, 'rows=' || v_n);

  -- limits: one at a time, three a day; a failed one does not use up the day --------------------------------------
  select * into res from isolation_test.try('a_owner', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_owner', 'a second export while one is being prepared is refused', res.msg like 'EXPORT_IN_PROGRESS%', coalesce(res.msg, 'ALLOWED'));
  update public.jobs set status = 'failed' where org_id = v_o and kind = 'data.export';
  for v_n in 1..3 loop
    select * into res from isolation_test.try('a_owner', format('select public.request_data_export(%L)', v_o));
    perform isolation_test.record('workspace', 'request_data_export', 'a_owner', 'export ' || v_n || ' of the day is allowed (a failed one does not count)', res.state is null, coalesce(res.msg, 'ok'));
    update public.jobs set status = 'done' where org_id = v_o and kind = 'data.export' and status = 'queued';
  end loop;
  select * into res from isolation_test.try('a_owner', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_owner', 'at most 3 exports a day', res.msg like 'EXPORT_LIMIT%', coalesce(res.msg, 'ALLOWED'));

  -- visibility and write protection ----------------------------------------------------------------------------
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.data_exports where org_id = %L', v_o));
  perform isolation_test.record('workspace', 'data_exports', 'a_owner', 'an owner sees the exports', v_n = 4, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_admin', format('select count(*) from public.data_exports where org_id = %L', v_o));
  perform isolation_test.record('workspace', 'data_exports', 'a_admin', 'an admin sees the exports', v_n = 4, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.data_exports where org_id = %L', v_o));
  perform isolation_test.record('workspace', 'data_exports', 'a_viewer', 'a viewer sees none', v_n <= 0, 'rows=' || v_n);
  select * into res from isolation_test.try('a_owner', format('update public.data_exports set status = ''ready'' where org_id = %L', v_o));
  perform isolation_test.record('workspace', 'data_exports', 'a_owner', 'no one can mark an export ready from a browser', res.state = '42501' or coalesce(res.rows_affected, 0) = 0, coalesce(res.state, 'rows=' || res.rows_affected));

  -- the worker finishes an export: ready for 7 days, the requester is told, then it expires -------------------------
  select e.job_id into v_job from public.data_exports e join public.jobs j on j.id = e.job_id where e.org_id = v_o and j.status = 'done' limit 1;
  v_key := 'org/' || v_o::text || '/exports/test.zip';
  select * into res from isolation_test.try('a_owner', format('select public.data_export_finish(%L, %L, 1234, ''{"brands":1}'')', v_job, v_key));
  perform isolation_test.record('workspace', 'data_export_finish', 'a_owner', 'only the worker can finish an export', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('postgres', format('select public.data_export_finish(%L, %L, 1234, ''{"brands":1}'')', v_job, 'org/other/exports/test.zip'));
  perform isolation_test.record('workspace', 'data_export_finish', 'postgres', 'a file outside the workspace folder is refused', res.state = '23514', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('postgres', format('select public.data_export_finish(%L, %L, 1234, ''{"brands":1}'')', v_job, v_key));
  select e.status, (e.expires_at between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour')::text into v_status, v_reason from public.data_exports e where e.job_id = v_job;
  perform isolation_test.record('workspace', 'data_exports', 'postgres', 'finished: ready, expires in 7 days', res.state is null and v_status = 'ready' and v_reason = 'true', coalesce(res.msg, v_status || ' ' || coalesce(v_reason, '?')));
  select count(*) into v_n from public.notifications n where n.org_id = v_o and n.type = 'data_export_ready' and n.user_id = (select e.requested_by from public.data_exports e where e.job_id = v_job);
  perform isolation_test.record('workspace', 'notifications', 'postgres', 'the requester is told it is ready', v_n = 1, 'rows=' || v_n);
  update public.data_exports set expires_at = now() - interval '1 minute' where job_id = v_job;
  select count(*) into v_n from public.data_exports_due_for_expiry() d where d.object_key = v_key;
  perform isolation_test.record('workspace', 'data_exports_due_for_expiry', 'postgres', 'after 7 days the file is listed for deletion', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('a_owner', 'select * from public.data_exports_due_for_expiry()');
  perform isolation_test.record('workspace', 'data_exports_due_for_expiry', 'a_owner', 'a browser cannot list files due for deletion', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('select public.data_export_mark_expired(%L)', (select e.id from public.data_exports e where e.job_id = v_job)));
  perform isolation_test.record('workspace', 'data_export_mark_expired', 'a_owner', 'a browser cannot mark an export', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  perform public.data_export_mark_expired((select e.id from public.data_exports e where e.job_id = v_job));
  select e.status into v_status from public.data_exports e where e.job_id = v_job;
  select count(*) into v_n from public.data_exports_due_for_expiry() d where d.object_key = v_key;
  perform isolation_test.record('workspace', 'data_export_mark_expired', 'postgres', 'once marked it is no longer listed', v_status = 'expired' and v_n = 0, v_status || ' ' || v_n);

  -- scheduled deletion: who, how ---------------------------------------------------------------------------------
  select * into res from isolation_test.try('a_viewer', format('select public.request_workspace_deletion(%L, %L)', v_o, 'Workspace Data'));
  perform isolation_test.record('workspace', 'request_workspace_deletion', 'a_viewer', 'a viewer cannot delete the workspace', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_admin', format('select public.request_workspace_deletion(%L, %L)', v_o, 'Workspace Data'));
  perform isolation_test.record('workspace', 'request_workspace_deletion', 'a_admin', 'an admin cannot delete the workspace', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('b_owner', format('select public.request_workspace_deletion(%L, %L)', v_o, 'Workspace Data'));
  perform isolation_test.record('workspace', 'request_workspace_deletion', 'b_owner', 'another workspace''s owner cannot delete it', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('anon', format('select public.request_workspace_deletion(%L, %L)', v_o, 'Workspace Data'));
  perform isolation_test.record('workspace', 'request_workspace_deletion', 'anon', 'signed-out callers cannot delete', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('select public.request_workspace_deletion(%L, %L)', v_o, 'workspace data'));
  perform isolation_test.record('workspace', 'request_workspace_deletion', 'a_owner', 'the name must match exactly', res.msg like 'CONFIRM_NAME%', coalesce(res.msg, 'ALLOWED'));
  insert into public.subscriptions (org_id, provider, provider_subscription_id, plan_id, billing_interval, status, current_period_start, current_period_end, last_event_at)
    values (v_o, 'razorpay', 'sub_wd', 'pro', 'yearly', 'active', now(), now() + interval '300 days', now());
  select * into res from isolation_test.try('a_owner', format('select public.request_workspace_deletion(%L, %L)', v_o, 'Workspace Data'));
  perform isolation_test.record('workspace', 'request_workspace_deletion', 'a_owner', 'a plan that will renew must be cancelled first', res.msg like 'CANCEL_SUBSCRIPTION_FIRST%', coalesce(res.msg, 'ALLOWED'));
  update public.subscriptions set cancel_requested = true where org_id = v_o;
  insert into public.invoices (org_id, provider, provider_invoice_id, amount_minor, currency, status, paid_at)
    values (v_o, 'razorpay', 'inv_wd', 1199900, 'INR', 'paid', now());

  select * into res from isolation_test.try('a_owner', format('select public.request_workspace_deletion(%L, %L)', v_o, 'Workspace Data'));
  perform isolation_test.record('workspace', 'request_workspace_deletion', 'a_owner', 'the owner can schedule deletion (a cancelled plan does not block it)', res.state is null, coalesce(res.msg, 'ok'));
  select o.status, o.suspended_reason, o.deletion_scheduled_for into v_status, v_reason, v_when from public.organizations o where o.id = v_o;
  perform isolation_test.record('workspace', 'organizations', 'postgres', 'locked and scheduled 30 days out',
    v_status = 'suspended' and v_reason = 'deletion' and v_when between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour', v_status || ' ' || coalesce(v_reason, '?'));

  -- what the lock stops ------------------------------------------------------------------------------------------
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.brands where org_id = %L', v_o));
  perform isolation_test.record('workspace', 'brands', 'a_viewer', 'members lose access at once', v_n = 0, 'rows=' || v_n);
  v_n := isolation_test.count_as('a_admin', format('select count(*) from public.brands where org_id = %L', v_o));
  perform isolation_test.record('workspace', 'brands', 'a_admin', 'admins lose access at once', v_n = 0, 'rows=' || v_n);
  -- a locked-out teammate cannot even see their own membership, so the app asks this instead of offering a new workspace
  v_n := isolation_test.count_as('a_viewer', 'select public.has_locked_workspace()::int');
  perform isolation_test.record('workspace', 'has_locked_workspace', 'a_viewer', 'a locked-out teammate is told their workspace is locked', v_n = 1, 'answer=' || v_n);
  v_n := isolation_test.count_as('b_owner', 'select public.has_locked_workspace()::int');
  perform isolation_test.record('workspace', 'has_locked_workspace', 'b_owner', 'it says nothing about other people''s workspaces', v_n = 0, 'answer=' || v_n);
  select * into res from isolation_test.try('anon', 'select public.has_locked_workspace()');
  perform isolation_test.record('workspace', 'has_locked_workspace', 'anon', 'signed-out callers cannot ask', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  v_n := isolation_test.count_as('a_owner', format('select count(*) from public.organizations where id = %L and deletion_scheduled_for is not null', v_o));
  perform isolation_test.record('workspace', 'organizations', 'a_owner', 'the owner can still see it, with the date', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('postgres', format('select public.credits_reserve(%L, %L, gen_random_uuid(), 1)', v_o, isolation_test.id('a_owner')));
  perform isolation_test.record('workspace', 'credits_reserve', 'postgres', 'no AI runs while locked', res.msg like 'ORG_NOT_ACTIVE%', coalesce(res.msg, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_owner', 'the day limit still applies', res.msg like 'EXPORT_LIMIT%', coalesce(res.msg, 'ALLOWED'));
  update public.data_exports set created_at = now() - interval '2 days' where org_id = v_o;
  select * into res from isolation_test.try('a_admin', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_admin', 'while locked an admin cannot export', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_owner', 'while locked the owner can still export', res.state is null, coalesce(res.msg, 'ok'));
  update public.jobs set status = 'done' where org_id = v_o and kind = 'data.export';

  -- cancel: owner only; nothing that fell due while locked is sent late --------------------------------------------
  update public.organizations set plan_id = 'starter' where id = v_o; -- a plan that publishes without review
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for)
    values (v_o, v_brand, v_acct, 'due while locked', 'scheduled', now() - interval '3 days') returning id into v_post;
  insert into public.scheduled_posts (org_id, brand_id, social_account_id, caption, status, scheduled_for)
    values (v_o, v_brand, v_acct, 'still ahead', 'scheduled', now() + interval '3 days') returning id into v_late;
  select * into res from isolation_test.try('a_admin', format('select public.cancel_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'cancel_workspace_deletion', 'a_admin', 'an admin cannot cancel the deletion', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('b_owner', format('select public.cancel_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'cancel_workspace_deletion', 'b_owner', 'another workspace''s owner cannot cancel it', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('select public.cancel_workspace_deletion(%L)', v_o));
  select o.status, o.suspended_reason, o.deletion_scheduled_for into v_status, v_reason, v_when from public.organizations o where o.id = v_o;
  perform isolation_test.record('workspace', 'cancel_workspace_deletion', 'a_owner', 'the owner can cancel: active again, dates cleared', res.state is null and v_status = 'active' and v_reason is null and v_when is null, coalesce(res.msg, v_status));
  select p.status into v_status from public.scheduled_posts p where p.id = v_post;
  perform isolation_test.record('workspace', 'scheduled_posts', 'postgres', 'a post that fell due while locked is not sent late', v_status = 'failed', v_status);
  select p.status into v_status from public.scheduled_posts p where p.id = v_late;
  perform isolation_test.record('workspace', 'scheduled_posts', 'postgres', 'a post still ahead stays scheduled', v_status = 'scheduled', v_status);
  v_n := isolation_test.count_as('a_viewer', format('select count(*) from public.brands where org_id = %L', v_o));
  perform isolation_test.record('workspace', 'brands', 'a_viewer', 'after cancelling, members are back', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('a_owner', format('select public.cancel_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'cancel_workspace_deletion', 'a_owner', 'nothing to cancel when nothing is scheduled', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select count(*) into v_n from public.audit_log where org_id = v_o and action in ('workspace.deletion_requested', 'workspace.deletion_canceled');
  perform isolation_test.record('workspace', 'audit_log', 'postgres', 'scheduling and cancelling are audited', v_n = 2, 'rows=' || v_n);

  -- the worker may only delete what is due, and must claim it before touching a file ------------------------------------
  select * into res from isolation_test.try('postgres', format('select public.begin_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'begin_workspace_deletion', 'postgres', 'an active workspace is never claimed', res.msg like 'NOT_DUE%', coalesce(res.msg, 'ALLOWED'));
  perform isolation_test.try('a_owner', format('select public.request_workspace_deletion(%L, %L)', v_o, 'Workspace Data'));
  select * into res from isolation_test.try('postgres', format('select public.begin_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'begin_workspace_deletion', 'postgres', 'before the 30 days are up nothing is claimed', res.msg like 'NOT_DUE%', coalesce(res.msg, 'ALLOWED'));
  select * into res from isolation_test.try('postgres', format('select public.finalize_workspace_deletion(%L, 0)', v_o));
  perform isolation_test.record('workspace', 'finalize_workspace_deletion', 'postgres', 'nothing is deleted before the date', res.msg like 'NOT_DUE%', coalesce(res.msg, 'ALLOWED'));
  update public.organizations set deletion_requested_at = now() - interval '31 days', deletion_scheduled_for = now() - interval '1 hour' where id = v_o;
  select count(*) into v_n from public.workspaces_due_for_deletion() d where d.id = v_o;
  perform isolation_test.record('workspace', 'workspaces_due_for_deletion', 'postgres', 'a workspace past its date is listed', v_n = 1, 'rows=' || v_n);
  select * into res from isolation_test.try('postgres', format('select public.finalize_workspace_deletion(%L, 0)', v_o));
  perform isolation_test.record('workspace', 'finalize_workspace_deletion', 'postgres', 'rows are not deleted without the claim', res.msg like 'NOT_DUE%', coalesce(res.msg, 'ALLOWED'));
  foreach v_tbl in array array['workspaces_due_for_deletion()', 'begin_workspace_deletion(%L)', 'finalize_workspace_deletion(%L, 0)'] loop
    select * into res from isolation_test.try('a_owner', 'select * from public.' || format(v_tbl, v_o));
    perform isolation_test.record('workspace', split_part(v_tbl, '(', 1), 'a_owner', 'a browser cannot run it', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  end loop;
  update public.subscriptions set cancel_requested = false where org_id = v_o;
  select * into res from isolation_test.try('postgres', format('select public.begin_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'begin_workspace_deletion', 'postgres', 'a workspace whose card would still be charged is not deleted', res.msg like 'CANCEL_SUBSCRIPTION_FIRST%', coalesce(res.msg, 'ALLOWED'));
  update public.subscriptions set cancel_requested = true where org_id = v_o;
  select * into res from isolation_test.try('postgres', format('select public.begin_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'begin_workspace_deletion', 'postgres', 'a due workspace is claimed', res.state is null, coalesce(res.msg, 'ok'));
  select * into res from isolation_test.try('postgres', format('select public.begin_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'begin_workspace_deletion', 'postgres', 'claiming again is fine (a retry after a storage error)', res.state is null, coalesce(res.msg, 'ok'));
  select * into res from isolation_test.try('a_owner', format('select public.cancel_workspace_deletion(%L)', v_o));
  perform isolation_test.record('workspace', 'cancel_workspace_deletion', 'a_owner', 'once files are being deleted it cannot be cancelled', res.msg like 'DELETION_STARTED%', coalesce(res.msg, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('select public.request_data_export(%L)', v_o));
  perform isolation_test.record('workspace', 'request_data_export', 'a_owner', 'once files are being deleted no export is started', res.state = '42501', coalesce(res.state, 'ALLOWED'));

  -- the final delete: the payment record is kept, the log keeps no content --------------------------------------------
  insert into public.audit_log (org_id, org_slug, action, target_type, target_id, metadata)
    values (v_o, 'iso-wd', 'invitation.created', 'invitation', 'x', '{"email":"someone@isolation.test"}');
  select * into res from isolation_test.try('postgres', format('select public.finalize_workspace_deletion(%L, 7)', v_o));
  perform isolation_test.record('workspace', 'finalize_workspace_deletion', 'postgres', 'a claimed workspace is deleted', res.state is null, coalesce(res.msg, 'ok'));
  select count(*) into v_n from public.organizations where id = v_o;
  perform isolation_test.record('workspace', 'organizations', 'postgres', 'the workspace is gone', v_n = 0, 'rows=' || v_n);
  select count(*) into v_n from public.audit_log where org_id is null and org_slug = 'iso-wd' and action = 'workspace.deleted'
     and metadata -> 'payments' -> 0 ->> 'provider_invoice_id' = 'inv_wd' and (metadata -> 'payments' -> 0 ->> 'amount_minor')::int = 1199900
     and (metadata ->> 'files_removed')::int = 7;
  perform isolation_test.record('workspace', 'audit_log', 'postgres', 'a record of the deletion and the payments is kept', v_n = 1, 'rows=' || v_n);
  select count(*) into v_n from public.audit_log where org_slug = 'iso-wd' and action <> 'workspace.deleted' and metadata <> '{}'::jsonb;
  perform isolation_test.record('workspace', 'audit_log', 'postgres', 'older log entries keep no content', v_n = 0, 'rows=' || v_n);
  select count(*) into v_n from public.audit_log where org_slug = 'iso-wd' and metadata::text like '%someone@isolation.test%';
  perform isolation_test.record('workspace', 'audit_log', 'postgres', 'no email address survives in the log', v_n = 0, 'rows=' || v_n);

  -- what the export worker reads ---------------------------------------------------------------------------------------
  select * into res from isolation_test.try('a_owner', format('select * from public.export_table_rows(%L, ''brands'', ''{}'', 10)', isolation_test.id('org_a')));
  perform isolation_test.record('workspace', 'export_table_rows', 'a_owner', 'a browser cannot read export data', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select * into res from isolation_test.try('a_owner', format('select public.export_members(%L)', isolation_test.id('org_a')));
  perform isolation_test.record('workspace', 'export_members', 'a_owner', 'a browser cannot read the member export', res.state = '42501', coalesce(res.state, 'ALLOWED'));
  select w.total, jsonb_array_length(w.rows) into v_total, v_rows_n from public.export_table_rows(isolation_test.id('org_a'), 'brands', '{}', 1000) w;
  perform isolation_test.record('workspace', 'export_table_rows', 'postgres', 'it returns this workspace''s rows and count', v_rows_n = v_total and v_rows_n >= 1, v_rows_n || ' of ' || v_total);
  select bool_and(r ->> 'org_id' = isolation_test.id('org_a')::text) into v_ok
    from public.export_table_rows(isolation_test.id('org_a'), 'brands', '{}', 1000) w, jsonb_array_elements(w.rows) r;
  perform isolation_test.record('workspace', 'export_table_rows', 'postgres', 'every row belongs to the workspace asked for', coalesce(v_ok, false), coalesce(v_ok::text, 'no rows'));
  select * into res from isolation_test.try('postgres', format('select * from public.export_table_rows(%L, ''brands'', ''{}'', 0)', isolation_test.id('org_a')));
  perform isolation_test.record('workspace', 'export_table_rows', 'postgres', 'a bad limit is refused', res.msg like 'BAD_LIMIT%', coalesce(res.msg, 'ALLOWED'));
  select w.total, jsonb_array_length(w.rows) into v_total, v_rows_n from public.export_table_rows(isolation_test.id('org_a'), 'audit_log', '{}', 1) w;
  perform isolation_test.record('workspace', 'export_table_rows', 'postgres', 'a limit cuts the rows but the total stays honest', v_rows_n = 1 and v_total > 1, v_rows_n || ' of ' || v_total);
  foreach v_tbl in array array['social_account_credentials', 'oauth_pending_pages', 'social_connect_states', 'webhook_receipts', 'billing_events', 'notifications', 'profiles', 'data_exports'] loop
    select * into res from isolation_test.try('postgres', format('select * from public.export_table_rows(%L, %L, ''{}'', 10)', isolation_test.id('org_a'), v_tbl));
    perform isolation_test.record('workspace', 'export_table_rows', 'postgres', v_tbl || ' never leaves', res.msg like 'NOT_EXPORTABLE%', coalesce(res.msg, 'ALLOWED'));
  end loop;
  foreach v_tbl in array array['pg_catalog.pg_class', 'brands; drop table public.brands'] loop
    select * into res from isolation_test.try('postgres', format('select * from public.export_table_rows(%L, %L, ''{}'', 10)', isolation_test.id('org_a'), v_tbl));
    perform isolation_test.record('workspace', 'export_table_rows', 'postgres', 'a made-up or system table is refused: ' || v_tbl, res.msg like 'UNKNOWN_TABLE%', coalesce(res.msg, 'ALLOWED'));
  end loop;
  insert into public.invitations (org_id, email, role, token_hash, invited_by) values (isolation_test.id('org_a'), 'omit@isolation.test', 'viewer', repeat('9', 64), isolation_test.id('a_owner'));
  select bool_and(not (r ? 'token_hash')) and count(*) >= 1 into v_ok
    from public.export_table_rows(isolation_test.id('org_a'), 'invitations', array['token_hash'], 1000) w, jsonb_array_elements(w.rows) r;
  perform isolation_test.record('workspace', 'export_table_rows', 'postgres', 'named columns (secret hashes) are left out', coalesce(v_ok, false), coalesce(v_ok::text, 'no rows'));
  select jsonb_array_length(public.export_members(isolation_test.id('org_a'))) into v_n;
  perform isolation_test.record('workspace', 'export_members', 'postgres', 'members come with name and email', v_n >= 3
    and not exists (select 1 from jsonb_array_elements(public.export_members(isolation_test.id('org_a'))) m where m ->> 'email' is null), 'members=' || v_n);
end;
$$;

-- The help assistant: the server writes, the person reads only their own, and the limits cannot be skipped.
do $$
declare
  v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b');
  v_owner uuid := isolation_test.id('a_owner'); v_viewer uuid := isolation_test.id('a_viewer');
  v_conv uuid; v_answer uuid; v_n int; v_cost numeric; v_ok boolean; res record;
begin
  -- signed-in people cannot call the server's functions, whatever they pass
  for res in
    select * from (values
      ('support_ask', format('select * from public.support_ask(%L, %L, null, ''hi'', 0.01, 30, 20)', v_a, v_owner)),
      ('support_finish', format('select public.support_finish(%L, ''done'', ''x'', ''{}'', ''m'', 1, 1, 0)', gen_random_uuid())),
      ('support_request', format('select public.support_request(%L, %L, ''contact'', ''a@b.co'', ''hi'', null, 5)', v_a, v_owner)),
      ('support_purge', 'select public.support_purge(90)')
    ) as f(name, sql)
  loop
    perform isolation_test.record('support', res.name, 'a_owner', 'server-only function refused',
      (isolation_test.try('a_owner', res.sql)).state = '42501', (isolation_test.try('a_owner', res.sql)).msg);
  end loop;

  -- a person who is not in the workspace cannot be asked for
  select * into res from isolation_test.try('postgres', format('select * from public.support_ask(%L, %L, null, ''hi'', 0.01, 30, 20)', v_b, v_owner));
  perform isolation_test.record('support', 'support_ask', 'postgres', 'refused for a non-member', res.msg = 'NOT_MEMBER', coalesce(res.msg, 'ALLOWED'));

  select conversation_id, answer_id into v_conv, v_answer from public.support_ask(v_a, v_viewer, null, 'how do I connect a channel', 0.01, 30, 20);
  perform isolation_test.record('support', 'support_ask', 'postgres', 'question and pending answer recorded',
    (select count(*) from public.support_messages where conversation_id = v_conv) = 2);

  -- someone else's conversation cannot be continued, from the same workspace or another
  select * into res from isolation_test.try('postgres', format('select * from public.support_ask(%L, %L, %L, ''hi'', 0.01, 30, 20)', v_a, v_owner, v_conv));
  perform isolation_test.record('support', 'support_ask', 'postgres', 'a colleague''s conversation is refused', res.msg = 'NOT_FOUND', coalesce(res.msg, 'ALLOWED'));
  select * into res from isolation_test.try('postgres', format('select * from public.support_ask(%L, %L, %L, ''hi'', 0.01, 30, 20)', v_b, isolation_test.id('b_owner'), v_conv));
  perform isolation_test.record('support', 'support_ask', 'postgres', 'another workspace''s conversation is refused', res.msg = 'NOT_FOUND', coalesce(res.msg, 'ALLOWED'));

  -- only the person who asked reads it; what it cost is not readable at all
  perform isolation_test.record('support', 'support_messages', 'a_viewer', 'reads their own chat',
    isolation_test.count_as('a_viewer', format('select count(*)::int from public.support_messages where conversation_id = %L', v_conv)) = 2);
  perform isolation_test.record('support', 'support_messages', 'a_owner', 'cannot read a colleague''s chat',
    isolation_test.count_as('a_owner', format('select count(*)::int from public.support_messages where conversation_id = %L', v_conv)) = 0);
  select * into res from isolation_test.try('a_viewer', 'select cost_usd from public.support_messages');
  perform isolation_test.record('support', 'support_messages', 'a_viewer', 'cost is not readable', res.state = '42501', coalesce(res.msg, 'ALLOWED'));

  -- daily limit counts questions, per person
  select * into res from isolation_test.try('postgres', format('select * from public.support_ask(%L, %L, null, ''again'', 0.01, 1, 20)', v_a, v_viewer));
  perform isolation_test.record('support', 'support_ask', 'postgres', 'daily limit holds', res.msg = 'SUPPORT_DAILY_LIMIT', coalesce(res.msg, 'ALLOWED'));

  -- the monthly cap counts what is held for answers still being written, across all workspaces
  select * into res from isolation_test.try('postgres', format('select * from public.support_ask(%L, %L, null, ''hi'', 0.01, 30, 0.015)', v_b, isolation_test.id('b_owner')));
  perform isolation_test.record('support', 'support_ask', 'postgres', 'monthly cap holds across workspaces', res.msg = 'SUPPORT_BUDGET', coalesce(res.msg, 'ALLOWED'));

  select public.support_finish(v_answer, 'done', 'Open Channels.', array['channels'], 'm', 100, 20, 0.002) into v_ok;
  select cost_usd into v_cost from public.support_messages where id = v_answer;
  perform isolation_test.record('support', 'support_finish', 'postgres', 'records the real cost', v_ok and v_cost = 0.002, 'cost=' || v_cost);
  select public.support_finish(v_answer, 'failed', '', '{}', 'm', 0, 0, 0) into v_ok;
  perform isolation_test.record('support', 'support_finish', 'postgres', 'finishes once only', not v_ok);

  -- rating: own answer yes, a colleague's no
  perform isolation_test.try('a_owner', format('select public.support_rate(%L, true)', v_answer));
  perform isolation_test.record('support', 'support_rate', 'a_owner', 'cannot rate a colleague''s answer',
    (select helpful from public.support_messages where id = v_answer) is null);
  perform isolation_test.try('a_viewer', format('select public.support_rate(%L, true)', v_answer));
  perform isolation_test.record('support', 'support_rate', 'a_viewer', 'rates their own answer',
    (select helpful from public.support_messages where id = v_answer) is true);

  -- requests to the team are limited per person
  perform public.support_request(v_a, v_viewer, 'feedback', 'v@isolation.test', 'one', v_conv, 2);
  perform public.support_request(v_a, v_viewer, 'contact', 'v@isolation.test', 'two', null, 2);
  select * into res from isolation_test.try('postgres', format('select public.support_request(%L, %L, ''contact'', ''v@isolation.test'', ''three'', null, 2)', v_a, v_viewer));
  perform isolation_test.record('support', 'support_request', 'postgres', 'daily limit holds', res.msg = 'SUPPORT_DAILY_LIMIT', coalesce(res.msg, 'ALLOWED'));

  -- retention
  select * into res from isolation_test.try('postgres', 'select public.support_purge(7)');
  perform isolation_test.record('support', 'support_purge', 'postgres', 'refuses a period that would forget this month''s spending', res.state = '22023', coalesce(res.msg, 'ALLOWED'));
  update public.support_messages set created_at = now() - interval '100 days' where conversation_id = v_conv;
  update public.support_conversations set last_message_at = now() - interval '100 days' where id = v_conv;
  perform public.support_purge(90);
  select count(*) into v_n from public.support_conversations where id = v_conv;
  perform isolation_test.record('support', 'support_purge', 'postgres', 'removes old chats', v_n = 0
    and exists (select 1 from public.support_messages where org_id = v_a), 'left=' || v_n);
end;
$$;

-- Who a workspace is for, custom roles and teams ---------------------------------------------------------------------------
do $$
declare
  v_c uuid; v_a uuid := isolation_test.id('org_a');
  v_owner uuid; v_admin uuid; v_editor uuid; v_new uuid; v_client uuid;
  v_writer uuid; v_guest uuid; v_team uuid;
  v_k text; f text; res record; v_n int; v_text text;
  c_writer constant text := '{"studio":"full","board":"edit","review":"view"}';
  c_client constant text := '{"review":"view","calendar":"view"}';
begin
  insert into isolation_test.ids values
    ('g_owner', '90000000-0000-0000-0000-000000000001'), ('g_admin', '90000000-0000-0000-0000-000000000002'),
    ('g_editor', '90000000-0000-0000-0000-000000000003'), ('g_new', '90000000-0000-0000-0000-000000000004'),
    ('g_client', '90000000-0000-0000-0000-000000000005');
  foreach v_k in array array['g_owner','g_admin','g_editor','g_new','g_client'] loop
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (isolation_test.id(v_k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_k || '@isolation.test', '', now(), '{}', '{}', now(), now());
  end loop;
  v_owner := isolation_test.id('g_owner'); v_admin := isolation_test.id('g_admin'); v_editor := isolation_test.id('g_editor');
  v_new := isolation_test.id('g_new'); v_client := isolation_test.id('g_client');

  -- the answers asked when a workspace is made
  select * into res from isolation_test.try('g_owner', $q$select public.create_organization('Org C','iso-org-c','6_10','agency')$q$);
  select id into v_c from public.organizations where slug = 'iso-org-c' and team_size = '6_10' and org_kind = 'agency';
  perform isolation_test.record('roles', 'create_organization', 'g_owner', 'stores the size and kind', res.state is null and v_c is not null, res.msg);
  select * into res from isolation_test.try('g_owner', $q$select public.create_organization('Org D','iso-org-d','huge',null)$q$);
  perform isolation_test.record('roles', 'create_organization', 'g_owner', 'refuses a size that is not offered', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));
  insert into public.memberships (org_id, user_id, role) values (v_c, v_admin, 'admin'), (v_c, v_editor, 'editor');

  select * into res from isolation_test.try('g_owner', format('update public.organizations set team_size = ''11_50'' where id = %L', v_c));
  perform isolation_test.record('roles', 'organizations', 'g_owner', 'positive control: the owner can change the size', res.rows_affected = 1, res.msg);
  select * into res from isolation_test.try('g_editor', format('update public.organizations set team_size = ''solo'' where id = %L', v_c));
  perform isolation_test.record('roles', 'organizations', 'g_editor', 'an editor cannot', coalesce(res.rows_affected, 0) = 0, res.msg);

  -- making a role
  select * into res from isolation_test.try('g_owner', format('select public.save_custom_role(%L, null, ''Writer'', ''Writes posts'', %L::jsonb)', v_c, c_writer));
  select id into v_writer from public.custom_roles where org_id = v_c and name = 'Writer' and base_role = 'editor';
  perform isolation_test.record('roles', 'save_custom_role', 'g_owner', 'positive control: the owner makes a role', res.state is null and v_writer is not null, res.msg);
  select * into res from isolation_test.try('g_admin', format('select public.save_custom_role(%L, null, ''Guest'', '''', %L::jsonb)', v_c, c_client));
  select id into v_guest from public.custom_roles where org_id = v_c and name = 'Guest' and base_role = 'viewer';
  perform isolation_test.record('roles', 'save_custom_role', 'g_admin', 'positive control: an admin too; view-only levels sit on Viewer', res.state is null and v_guest is not null, res.msg);
  foreach v_k in array array['g_editor','b_owner','anon'] loop
    select * into res from isolation_test.try(v_k, format('select public.save_custom_role(%L, null, ''Sneaky'', '''', %L::jsonb)', v_c, c_writer));
    perform isolation_test.record('roles', 'save_custom_role', v_k, 'cannot make a role here', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try(v_k, format('select public.delete_custom_role(%L, %L)', v_c, v_writer));
    perform isolation_test.record('roles', 'delete_custom_role', v_k, 'cannot delete one', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  foreach f in array array[
    format('select public.save_custom_role(%L, null, ''Boss'', '''', ''{"team":"full"}''::jsonb)', v_c),
    format('select public.save_custom_role(%L, null, ''Bad'', '''', ''{"studio":"everything"}''::jsonb)', v_c),
    format('select public.save_custom_role(%L, null, ''Bad2'', '''', ''{"billing":"full"}''::jsonb)', v_c),
    format('select public.save_custom_role(%L, null, ''Admin'', '''', ''{}''::jsonb)', v_c)
  ] loop
    select * into res from isolation_test.try('g_owner', f);
    perform isolation_test.record('roles', 'save_custom_role', 'g_owner', 'refuses managing people, unknown levels and screens, and built-in names', res.state = '22023', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('g_owner', format('select public.save_custom_role(%L, null, ''writer'', '''', ''{}''::jsonb)', v_c));
  perform isolation_test.record('roles', 'save_custom_role', 'g_owner', 'one name once, whatever the capitals', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('g_owner', format('select public.save_custom_role(%L, %L, ''Taken'', '''', ''{}''::jsonb)', v_c, (select id from public.custom_roles where org_id = v_a limit 1)));
  perform isolation_test.record('roles', 'save_custom_role', 'g_owner', 'cannot change another workspace''s role', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array[
    format('insert into public.custom_roles (org_id, name, base_role, levels) values (%L, ''x'', ''editor'', ''{}'')', v_c),
    format('update public.custom_roles set levels = ''{"team":"full"}'' where org_id = %L', v_c),
    format('delete from public.custom_roles where org_id = %L', v_c)
  ] loop
    select * into res from isolation_test.try('g_owner', f);
    perform isolation_test.record('roles', 'custom_roles', 'g_owner', 'no direct writes, even for the owner: ' || left(f, 24), res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;

  -- giving a role to a person
  select * into res from isolation_test.try('g_owner', format('select public.assign_custom_role(%L, %L, %L)', v_c, v_editor, v_writer));
  perform isolation_test.record('roles', 'assign_custom_role', 'g_owner', 'the person gets the role''s access, and nothing it does not name', res.state is null
    and exists (select 1 from public.memberships where org_id = v_c and user_id = v_editor and role = 'editor' and custom_role_id = v_writer)
    and (select level from public.feature_access where org_id = v_c and user_id = v_editor and feature = 'studio') = 'full'
    and (select level from public.feature_access where org_id = v_c and user_id = v_editor and feature = 'brand') = 'none'
    and (select level from public.feature_access where org_id = v_c and user_id = v_editor and feature = 'content_factory') = 'full', res.msg);
  foreach f in array array[
    format('g_admin|select public.assign_custom_role(%L, %L, %L)', v_c, v_owner, v_writer),
    format('g_admin|select public.assign_custom_role(%L, %L, %L)', v_c, v_admin, v_writer),
    format('g_owner|select public.assign_custom_role(%L, %L, %L)', v_c, v_owner, v_writer),
    format('g_editor|select public.assign_custom_role(%L, %L, %L)', v_c, v_admin, v_writer),
    format('b_owner|select public.assign_custom_role(%L, %L, %L)', v_c, v_editor, v_guest)
  ] loop
    select * into res from isolation_test.try(split_part(f, '|', 1), split_part(f, '|', 2));
    perform isolation_test.record('roles', 'assign_custom_role', split_part(f, '|', 1), 'not on an owner, yourself, or without the right', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('g_owner', format('select public.assign_custom_role(%L, %L, %L)', v_c, v_editor, (select id from public.custom_roles where org_id = v_a limit 1)));
  perform isolation_test.record('roles', 'assign_custom_role', 'g_owner', 'another workspace''s role cannot be used', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('g_owner', format('update public.memberships set custom_role_id = %L where org_id = %L and user_id = %L', v_guest, v_c, v_admin));
  perform isolation_test.record('roles', 'memberships', 'g_owner', 'a role that does not fit is refused', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));

  -- changing a role reaches its people
  select * into res from isolation_test.try('g_owner', format('select public.save_custom_role(%L, %L, ''Writer'', '''', %L::jsonb)', v_c, v_writer, c_client));
  perform isolation_test.record('roles', 'save_custom_role', 'g_owner', 'a changed role changes its people', res.state is null
    and exists (select 1 from public.memberships where org_id = v_c and user_id = v_editor and role = 'viewer' and custom_role_id = v_writer)
    and (select level from public.feature_access where org_id = v_c and user_id = v_editor and feature = 'studio') = 'none'
    and (select level from public.feature_access where org_id = v_c and user_id = v_editor and feature = 'calendar') = 'view', res.msg);
  select * into res from isolation_test.try('g_owner', format('update public.memberships set role = ''editor'' where org_id = %L and user_id = %L', v_c, v_editor));
  perform isolation_test.record('roles', 'memberships', 'g_owner', 'choosing a built-in role drops the custom one', res.rows_affected = 1
    and (select custom_role_id is null from public.memberships where org_id = v_c and user_id = v_editor), res.msg);

  -- inviting to a role
  delete from public.memberships where org_id = v_c and user_id = v_admin;
  select * into res from isolation_test.try('g_owner', format(
    'insert into public.invitations (org_id, email, role, custom_role_id, token_hash, invited_by) values (%L, ''g_client@isolation.test'', ''owner'', %L, %L, %L)',
    v_c, v_guest, encode(sha256(convert_to('token-client', 'UTF8')), 'hex'), v_owner));
  perform isolation_test.record('roles', 'invitations', 'g_owner', 'an invitation to a role takes its built-in role, whatever was asked', res.rows_affected = 1
    and (select role = 'viewer' from public.invitations where org_id = v_c and custom_role_id = v_guest), res.msg);
  select * into res from isolation_test.try('g_client', $q$select public.accept_invitation('token-client')$q$);
  perform isolation_test.record('roles', 'accept_invitation', 'g_client', 'joining gives exactly the role''s access', res.state is null
    and exists (select 1 from public.memberships where org_id = v_c and user_id = v_client and role = 'viewer' and custom_role_id = v_guest)
    and (select level from public.feature_access where org_id = v_c and user_id = v_client and feature = 'calendar') = 'view'
    and (select level from public.feature_access where org_id = v_c and user_id = v_client and feature = 'brand') = 'none'
    and (select level from public.feature_access where org_id = v_c and user_id = v_client and feature = 'board') = 'none', res.msg);
  select * into res from isolation_test.try('g_owner', format(
    'insert into public.invitations (org_id, email, custom_role_id, role, token_hash, invited_by) values (%L, ''x@isolation.test'', %L, ''viewer'', repeat(''9'', 64), %L)',
    v_c, (select id from public.custom_roles where org_id = v_a limit 1), v_owner));
  perform isolation_test.record('roles', 'invitations', 'g_owner', 'not to another workspace''s role', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  -- deleting a role
  select * into res from isolation_test.try('g_owner', format(
    'insert into public.invitations (org_id, email, role, custom_role_id, token_hash, invited_by) values (%L, ''g_new@isolation.test'', ''viewer'', %L, repeat(''8'', 64), %L)', v_c, v_guest, v_owner));
  select * into res from isolation_test.try('g_owner', format('select public.delete_custom_role(%L, %L)', v_c, v_guest));
  perform isolation_test.record('roles', 'delete_custom_role', 'g_owner', 'open invitations are withdrawn and people keep their access', res.state is null
    and not exists (select 1 from public.invitations where org_id = v_c and email = 'g_new@isolation.test')
    and exists (select 1 from public.memberships where org_id = v_c and user_id = v_client and custom_role_id is null)
    and (select level from public.feature_access where org_id = v_c and user_id = v_client and feature = 'calendar') = 'view', res.msg);

  -- teams
  select * into res from isolation_test.try('g_owner', format('select public.save_team(%L, null, ''Editors'', '''', array[%L, %L]::uuid[])', v_c, v_owner, v_editor));
  select id into v_team from public.teams where org_id = v_c and name = 'Editors';
  perform isolation_test.record('roles', 'save_team', 'g_owner', 'positive control: a team with its people', res.state is null
    and (select count(*) from public.team_members where org_id = v_c and team_id = v_team) = 2, res.msg);
  perform isolation_test.record('roles', 'teams', 'g_editor', 'a member sees their teams', isolation_test.count_as('g_editor', format('select count(*) from public.team_members where org_id = %L', v_c)) = 2);
  select * into res from isolation_test.try('g_editor', format('select public.save_team(%L, null, ''Mine'', '''', ''{}''::uuid[])', v_c));
  perform isolation_test.record('roles', 'save_team', 'g_editor', 'an editor cannot make a team', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('g_editor', format('select public.save_team(%L, %L, ''Renamed'', '''', ''{}''::uuid[])', v_c, v_team));
  perform isolation_test.record('roles', 'save_team', 'g_editor', 'or change one', res.state = '42501'
    and (select count(*) from public.team_members where org_id = v_c and team_id = v_team) = 2, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.save_team(%L, null, ''Intruders'', '''', ''{}''::uuid[])', v_c));
  perform isolation_test.record('roles', 'save_team', 'b_owner', 'another workspace cannot make one here', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('g_owner', format('select public.save_team(%L, %L, ''Editors'', '''', array[%L]::uuid[])', v_c, v_team, isolation_test.id('b_owner')));
  perform isolation_test.record('roles', 'save_team', 'g_owner', 'someone from outside the workspace cannot be put in a team', res.state = '23503'
    and (select count(*) from public.team_members where org_id = v_c and team_id = v_team) = 2, coalesce(res.msg, 'ACCEPTED'));
  delete from public.memberships where org_id = v_c and user_id = v_editor;
  perform isolation_test.record('roles', 'team_members', 'postgres', 'leaving the workspace leaves its teams', (select count(*) from public.team_members where org_id = v_c and team_id = v_team) = 1);

  -- a plan without custom roles
  update public.organizations set plan_id = 'starter' where id = v_c;
  select * into res from isolation_test.try('g_owner', format('select public.save_custom_role(%L, null, ''Late'', '''', ''{}''::jsonb)', v_c));
  perform isolation_test.record('roles', 'save_custom_role', 'g_owner', 'not on a plan without custom roles', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('g_owner', format('select public.assign_custom_role(%L, %L, %L)', v_c, v_client, v_writer));
  perform isolation_test.record('roles', 'assign_custom_role', 'g_owner', 'nor give one out', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('g_owner', format('select public.delete_custom_role(%L, %L)', v_c, v_writer));
  perform isolation_test.record('roles', 'delete_custom_role', 'g_owner', 'but an existing one can still be removed', res.state is null, res.msg);

  foreach f in array array['public.save_custom_role(uuid,uuid,text,text,jsonb)', 'public.delete_custom_role(uuid,uuid)',
    'public.assign_custom_role(uuid,uuid,uuid)', 'public.save_team(uuid,uuid,text,text,uuid[])', 'public.create_organization(text,text,text,text)'] loop
    perform isolation_test.record('roles', split_part(f, '(', 1), 'anon', 'signed-out visitors cannot execute', not has_function_privilege('anon', f, 'execute'));
  end loop;
  -- left in place for the workspace deletion at the end: a member who holds a custom role must not block it
  insert into public.custom_roles (org_id, name, base_role, levels)
    select v_a, 'Kept until deletion', m.role, '{}'::jsonb from public.memberships m where m.org_id = v_a and m.role in ('editor', 'reviewer', 'viewer') limit 1;
  update public.memberships m set custom_role_id = r.id from public.custom_roles r
    where m.org_id = v_a and r.org_id = v_a and r.name = 'Kept until deletion' and m.role = r.base_role;
  perform isolation_test.record('roles', 'memberships', 'postgres', 'a member of org A holds a role when it is deleted',
    exists (select 1 from public.memberships where org_id = v_a and custom_role_id is not null));
  perform isolation_test.record('roles', 'apply_role_levels', 'authenticated', 'cannot be called directly', not has_function_privilege('authenticated', 'private.apply_role_levels(uuid,uuid,jsonb)', 'execute'));
end;
$$;

-- Approval steps: each step is decided by the right person, in order, and only the last one approves ------------------------
do $$
declare
  v_e uuid; v_brand uuid; v_team uuid; v_owner uuid; v_writer uuid; v_editor uuid; v_final uuid;
  v_k text; f text; res record; i1 uuid; i2 uuid; i3 uuid; i4 uuid; i5 uuid; i6 uuid; i7 uuid; i8 uuid;
  c_two text;
begin
  insert into isolation_test.ids values
    ('h_owner', '80000000-0000-0000-0000-000000000001'), ('h_writer', '80000000-0000-0000-0000-000000000002'),
    ('h_editor', '80000000-0000-0000-0000-000000000003'), ('h_final', '80000000-0000-0000-0000-000000000004');
  foreach v_k in array array['h_owner','h_writer','h_editor','h_final'] loop
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (isolation_test.id(v_k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_k || '@isolation.test', '', now(), '{}', '{}', now(), now());
  end loop;
  v_owner := isolation_test.id('h_owner'); v_writer := isolation_test.id('h_writer');
  v_editor := isolation_test.id('h_editor'); v_final := isolation_test.id('h_final');
  select * into res from isolation_test.try('h_owner', $q$select public.create_organization('Org E','iso-org-e')$q$);
  select id into v_e from public.organizations where slug = 'iso-org-e';
  select id into v_brand from public.brands where org_id = v_e limit 1;
  insert into public.memberships (org_id, user_id, role) values (v_e, v_writer, 'editor'), (v_e, v_editor, 'editor'), (v_e, v_final, 'reviewer');
  insert into public.feature_access (org_id, user_id, feature, level) values (v_e, v_editor, 'review', 'full');
  insert into public.teams (org_id, name) values (v_e, 'Editors') returning id into v_team;
  insert into public.team_members (org_id, team_id, user_id) values (v_e, v_team, v_editor);
  insert into public.content_items (org_id, brand_id, type, status, title, body, created_by)
    select v_e, v_brand, 'caption', 'ready', 'S' || n, 'body ' || n, v_writer from generate_series(1, 8) n;
  select id into i1 from public.content_items where org_id = v_e and title = 'S1';
  select id into i2 from public.content_items where org_id = v_e and title = 'S2';
  select id into i3 from public.content_items where org_id = v_e and title = 'S3';
  select id into i4 from public.content_items where org_id = v_e and title = 'S4';
  select id into i5 from public.content_items where org_id = v_e and title = 'S5';
  select id into i6 from public.content_items where org_id = v_e and title = 'S6';
  select id into i7 from public.content_items where org_id = v_e and title = 'S7';
  select id into i8 from public.content_items where org_id = v_e and title = 'S8';
  c_two := format('[{"name":"Editor check","kind":"team","value":"%s"},{"name":"Final","kind":"user","value":"%s"}]', v_team, v_final);

  -- setting the steps
  foreach v_k in array array['h_writer','b_owner','anon'] loop
    select * into res from isolation_test.try(v_k, format('select public.save_approval_steps(%L, %L::jsonb)', v_e, c_two));
    perform isolation_test.record('steps', 'save_approval_steps', v_k, 'cannot set them', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  foreach f in array array[
    format('[{"name":"Writer signs","kind":"user","value":"%s"}]', v_writer),
    '[{"name":"a","kind":"anyone"},{"name":"b","kind":"anyone"},{"name":"c","kind":"anyone"},{"name":"d","kind":"anyone"}]',
    format('[{"name":"Theirs","kind":"team","value":"%s"}]', (select id from public.teams where org_id = isolation_test.id('org_a') limit 1)),
    format('[{"name":"Theirs","kind":"user","value":"%s"}]', isolation_test.id('b_owner')),
    '[{"name":"","kind":"anyone"}]', '[{"name":"x","kind":"everyone"}]'
  ] loop
    select * into res from isolation_test.try('h_owner', format('select public.save_approval_steps(%L, %L::jsonb)', v_e, f));
    perform isolation_test.record('steps', 'save_approval_steps', 'h_owner', 'refuses a step nobody can decide, four steps, outsiders and nonsense', res.state = '22023', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('h_owner', format('select public.save_approval_steps(%L, %L::jsonb)', v_e, c_two));
  perform isolation_test.record('steps', 'save_approval_steps', 'h_owner', 'positive control: two steps', res.state is null and (select count(*) from public.approval_steps where org_id = v_e) = 2, res.msg);
  foreach f in array array[
    format('insert into public.approval_steps (org_id, position, name) values (%L, 3, ''x'')', v_e),
    format('delete from public.approval_steps where org_id = %L', v_e),
    format('update public.review_requests set step = 2, steps = 2 where org_id = %L', v_e)
  ] loop
    select * into res from isolation_test.try('h_owner', f);
    perform isolation_test.record('steps', 'direct writes', 'h_owner', 'refused: ' || left(f, 30), res.state = '42501' or coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'ACCEPTED'));
  end loop;

  -- step 1, then step 2
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L, %L)', i1, v_final));
  perform isolation_test.record('steps', 'submit_for_review', 'h_writer', 'the step decides the reviewer, not the writer', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L)', i1));
  perform isolation_test.record('steps', 'submit_for_review', 'h_writer', 'starts at step 1 and tells who the step names', res.state is null
    and exists (select 1 from public.review_requests where content_item_id = i1 and status = 'pending' and step = 1 and steps = 2 and step_name = 'Editor check')
    and exists (select 1 from public.notifications where org_id = v_e and user_id = v_editor and type = 'assigned_for_review')
    and not exists (select 1 from public.notifications where org_id = v_e and user_id = v_final), res.msg);
  select * into res from isolation_test.try('h_final', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('steps', 'decide_review', 'h_final', 'cannot take a step meant for someone else', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_final', format('select public.decide_review(%L, ''send_back'')', i1));
  perform isolation_test.record('steps', 'decide_review', 'h_final', 'nor send it back', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_writer', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('steps', 'decide_review', 'h_writer', 'the writer cannot approve', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'', ''reads well'')', i1));
  perform isolation_test.record('steps', 'decide_review', 'h_editor', 'step 1 hands over to step 2 and does not approve the post', res.state is null
    and exists (select 1 from public.content_items where id = i1 and status = 'in_review' and approved_at is null)
    and exists (select 1 from public.review_requests where content_item_id = i1 and status = 'pending' and step = 2)
    and exists (select 1 from public.notifications where org_id = v_e and user_id = v_final and title like '%step 2 of 2%'), res.msg);
  perform isolation_test.record('steps', 'publishing', 'postgres', 'a half-approved post cannot be published',
    private.publish_block_reason(v_e, i1, v_brand) is not null);
  select * into res from isolation_test.try('h_owner', format('update public.content_items set status = ''approved'' where id = %L', i1));
  perform isolation_test.record('steps', 'content_items', 'h_owner', 'nobody can mark it approved by hand', coalesce(res.rows_affected, 0) = 0 or res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  begin
    update public.content_items set status = 'approved' where id = i1;
    perform isolation_test.record('steps', 'content_items', 'postgres', 'server code cannot either, after only step 1', false, 'ACCEPTED');
  exception when insufficient_privilege then
    perform isolation_test.record('steps', 'content_items', 'postgres', 'server code cannot either, after only step 1', true);
  end;
  perform isolation_test.record('steps', 'review_steps', 'h_final', 'the screen is told it is their turn',
    isolation_test.count_as('h_final', format('select count(*) from public.review_steps(%L, array[%L]::uuid[]) where step = 2 and steps = 2 and can_approve and named', v_e, i1)) = 1
    and isolation_test.count_as('h_editor', format('select count(*) from public.review_steps(%L, array[%L]::uuid[]) where can_approve or can_send_back', v_e, i1)) = 0);
  perform isolation_test.record('steps', 'review_steps', 'b_owner', 'another workspace learns nothing',
    isolation_test.count_as('b_owner', format('select count(*) from public.review_steps(%L, array[%L]::uuid[])', v_e, i1)) = 0);
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('steps', 'decide_review', 'h_editor', 'cannot also take step 2', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_final', format('select public.decide_review(%L, ''approve'')', i1));
  perform isolation_test.record('steps', 'decide_review', 'h_final', 'the last step approves the post', res.state is null
    and exists (select 1 from public.content_items where id = i1 and status = 'approved' and approved_at is not null), res.msg);

  -- sending back starts again at step 1
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L)', i2));
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i2));
  select * into res from isolation_test.try('h_final', format('select public.decide_review(%L, ''send_back'', ''change the opening'')', i2));
  perform isolation_test.record('steps', 'decide_review', 'h_final', 'sent back at step 2 goes to the writer', res.state is null
    and exists (select 1 from public.content_items where id = i2 and status = 'rejected'), res.msg);
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L)', i2));
  perform isolation_test.record('steps', 'submit_for_review', 'h_writer', 'and it starts again at step 1', res.state is null
    and exists (select 1 from public.review_requests where content_item_id = i2 and status = 'pending' and step = 1), res.msg);
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i2));
  update public.content_items set body = 'changed after step 1' where id = i2;
  perform isolation_test.record('steps', 'content change', 'postgres', 'a change between steps withdraws the round',
    exists (select 1 from public.content_items where id = i2 and status = 'ready')
    and not exists (select 1 from public.review_requests where content_item_id = i2 and status = 'pending'));

  -- approving straight from the queue only passes step 1
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i7));
  perform isolation_test.record('steps', 'decide_review', 'h_editor', 'approving a ready post passes step 1 only', res.state is null
    and exists (select 1 from public.content_items where id = i7 and status = 'in_review')
    and exists (select 1 from public.review_requests where content_item_id = i7 and status = 'pending' and step = 2), res.msg);

  -- an owner stands in, but not for two steps
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L)', i3));
  select * into res from isolation_test.try('h_owner', format('select public.decide_review(%L, ''approve'')', i3));
  perform isolation_test.record('steps', 'decide_review', 'h_owner', 'an owner can stand in for a step', res.state is null, res.msg);
  select * into res from isolation_test.try('h_owner', format('select public.decide_review(%L, ''approve'')', i3));
  perform isolation_test.record('steps', 'decide_review', 'h_owner', 'but not take the next one too while its person can', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- nobody named can act (the writer is the only editor and the owner is the sender): any approver may
  update public.content_items set created_by = v_editor where id = i6;
  select * into res from isolation_test.try('h_owner', format('select public.submit_for_review(%L)', i6));
  select * into res from isolation_test.try('h_final', format('select public.decide_review(%L, ''approve'')', i6));
  perform isolation_test.record('steps', 'decide_review', 'h_final', 'a step its own people cannot take does not stick', res.state is null, res.msg);

  -- two steps anyone may approve still need two people
  select * into res from isolation_test.try('h_owner', format('select public.save_approval_steps(%L, %L::jsonb)', v_e, '[{"name":"One","kind":"anyone"},{"name":"Two","kind":"anyone"}]'));
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L)', i4));
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i4));
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i4));
  perform isolation_test.record('steps', 'decide_review', 'h_editor', 'one person, one step', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_final', format('select public.decide_review(%L, ''approve'')', i4));
  perform isolation_test.record('steps', 'decide_review', 'h_final', 'a second person finishes it', res.state is null
    and exists (select 1 from public.content_items where id = i4 and status = 'approved'), res.msg);

  -- the named person left
  select * into res from isolation_test.try('h_owner', format('select public.save_approval_steps(%L, %L::jsonb)', v_e, c_two));
  delete from public.memberships where org_id = v_e and user_id = v_final;
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L)', i5));
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i5));
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i5));
  perform isolation_test.record('steps', 'decide_review', 'h_editor', 'a departed person''s step does not open to anyone', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_owner', format('select public.decide_review(%L, ''approve'')', i5));
  perform isolation_test.record('steps', 'decide_review', 'h_owner', 'the owner covers it', res.state is null
    and exists (select 1 from public.content_items where id = i5 and status = 'approved'), res.msg);

  -- a plan without maker-checker: one approval, as before
  update public.organizations set plan_id = 'starter' where id = v_e;
  perform isolation_test.record('steps', 'review_steps', 'h_owner', 'no steps on a plan without them',
    isolation_test.count_as('h_owner', format('select count(*) from public.review_steps(%L, array[%L]::uuid[])', v_e, i8)) = 0);
  select * into res from isolation_test.try('h_writer', format('select public.submit_for_review(%L)', i8));
  select * into res from isolation_test.try('h_editor', format('select public.decide_review(%L, ''approve'')', i8));
  perform isolation_test.record('steps', 'decide_review', 'h_editor', 'one approval is enough there', res.state is null
    and exists (select 1 from public.content_items where id = i8 and status = 'approved'), res.msg);
  select * into res from isolation_test.try('h_owner', format('select public.save_approval_steps(%L, %L::jsonb)', v_e, '[{"name":"One","kind":"anyone"}]'));
  perform isolation_test.record('steps', 'save_approval_steps', 'h_owner', 'cannot add steps on that plan', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('h_owner', format('select public.save_approval_steps(%L, ''[]''::jsonb)', v_e));
  perform isolation_test.record('steps', 'save_approval_steps', 'h_owner', 'but can clear them', res.state is null and not exists (select 1 from public.approval_steps where org_id = v_e), res.msg);

  foreach f in array array['public.review_steps(uuid,uuid[])', 'public.save_approval_steps(uuid,jsonb)'] loop
    perform isolation_test.record('steps', split_part(f, '(', 1), 'anon', 'signed-out visitors cannot execute', not has_function_privilege('anon', f, 'execute'));
  end loop;
  foreach f in array array['private.notify_step(uuid)', 'private.decide_one(uuid,text,text,uuid)', 'private.can_approve_step(uuid,uuid,integer,uuid,uuid,uuid)'] loop
    perform isolation_test.record('steps', split_part(f, '(', 1), 'authenticated', 'cannot be called directly', not has_function_privilege('authenticated', f, 'execute'));
  end loop;
end;
$$;

-- Projects: full board access makes them, tasks sit in them, and nothing crosses a workspace ------------------------------
do $$
declare
  v_f uuid; v_brand uuid; v_brand2 uuid; v_owner uuid; v_editor uuid; v_viewer uuid; v_p uuid; v_t uuid; v_team_a uuid;
  v_k text; f text; res record;
  v_save text := 'select public.save_project(%L, %L, %L, %L, ''the brief'', ''the goals'', ''active'', %L, %L, %L, %L)';
  v_new text := 'select public.board_create_ticket(%L, %L, '''', ''task'', ''medium'', ''backlog'', %L, null, null, null, %L, ''Carousel'', ''1080x1350'', %L)';
begin
  insert into isolation_test.ids values
    ('j_owner', '60000000-0000-0000-0000-000000000001'), ('j_editor', '60000000-0000-0000-0000-000000000002'),
    ('j_viewer', '60000000-0000-0000-0000-000000000003');
  foreach v_k in array array['j_owner','j_editor','j_viewer'] loop
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (isolation_test.id(v_k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_k || '@isolation.test', '', now(), '{}', '{}', now(), now());
  end loop;
  v_owner := isolation_test.id('j_owner'); v_editor := isolation_test.id('j_editor'); v_viewer := isolation_test.id('j_viewer');
  select * into res from isolation_test.try('j_owner', $q$select public.create_organization('Org F','iso-org-f')$q$);
  select id into v_f from public.organizations where slug = 'iso-org-f';
  select id into v_brand from public.brands where org_id = v_f limit 1;
  insert into public.brands (org_id, name) values (v_f, 'Second brand') returning id into v_brand2;
  insert into public.memberships (org_id, user_id, role) values (v_f, v_editor, 'editor'), (v_f, v_viewer, 'viewer');
  select id into v_team_a from public.teams where org_id = isolation_test.id('org_a') limit 1;

  -- who may make one
  foreach v_k in array array['j_editor','j_viewer','b_owner','anon'] loop
    select * into res from isolation_test.try(v_k, format(v_save, v_f, null, v_brand, 'Sneaky', null, null, null, null));
    perform isolation_test.record('projects', 'save_project', v_k, 'cannot make a project', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('j_owner', format(v_save, v_f, null, v_brand, 'Diwali', v_editor, null, '2027-01-01', '2027-02-01'));
  select id into v_p from public.projects where org_id = v_f and name = 'Diwali' and brand_id = v_brand and lead_id = v_editor;
  perform isolation_test.record('projects', 'save_project', 'j_owner', 'positive control', res.state is null and v_p is not null, res.msg);
  foreach f in array array[
    format(v_save, v_f, null, isolation_test.id('brand_b'), 'Their brand', null, null, null, null),
    format(v_save, v_f, null, v_brand, 'Outsider leads', isolation_test.id('b_owner'), null, null, null),
    format(v_save, v_f, null, v_brand, 'Their team', null, v_team_a, null, null),
    format(v_save, v_f, null, v_brand, 'Backwards', null, null, '2027-02-01', '2027-01-01'),
    format(v_save, v_f, null, null, 'No brand', null, null, null, null)
  ] loop
    select * into res from isolation_test.try('j_owner', f);
    perform isolation_test.record('projects', 'save_project', 'j_owner', 'refuses another workspace''s brand, people and team, and impossible dates', res.state = '22023', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('j_owner', format(v_save, v_f, (select id from public.projects where org_id = isolation_test.id('org_a') limit 1), v_brand, 'Taken', null, null, null, null));
  perform isolation_test.record('projects', 'save_project', 'j_owner', 'cannot change another workspace''s project', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format(v_save, v_f, null, v_brand, 'diwali', null, null, null, null));
  perform isolation_test.record('projects', 'save_project', 'j_owner', 'one name per brand, whatever the capitals', res.state = '23505', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array[
    format('insert into public.projects (org_id, name) values (%L, ''x'')', v_f),
    format('update public.projects set name = ''x'' where org_id = %L', v_f),
    format('delete from public.projects where org_id = %L', v_f)
  ] loop
    select * into res from isolation_test.try('j_owner', f);
    perform isolation_test.record('projects', 'projects', 'j_owner', 'no direct writes: ' || left(f, 20), res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  perform isolation_test.record('projects', 'projects', 'j_viewer', 'board view can read them',
    isolation_test.count_as('j_viewer', format('select count(*) from public.projects where org_id = %L', v_f)) = 1);
  insert into public.feature_access (org_id, user_id, feature, level) values (v_f, v_viewer, 'board', 'none')
    on conflict (org_id, user_id, feature) do update set level = 'none';
  perform isolation_test.record('projects', 'projects', 'j_viewer', 'no board access sees none',
    isolation_test.count_as('j_viewer', format('select count(*) from public.projects where org_id = %L', v_f)) = 0);

  -- tasks in a project
  select * into res from isolation_test.try('j_editor', format(v_new, v_f, 'Teaser', v_brand2, v_p, 'whatsapp'));
  select id into v_t from public.tickets where org_id = v_f and title = 'Teaser';
  perform isolation_test.record('projects', 'board_create_ticket', 'j_editor', 'an editor adds a task, which takes the project''s brand and keeps the brief', res.state is null
    and exists (select 1 from public.tickets where id = v_t and project_id = v_p and brand_id = v_brand and format = 'Carousel' and size = '1080x1350' and source = 'whatsapp'), res.msg);
  select * into res from isolation_test.try('j_owner', format(v_new, v_f, 'Theirs', v_brand, (select id from public.projects where org_id = isolation_test.id('org_a') limit 1), 'app'));
  perform isolation_test.record('projects', 'board_create_ticket', 'j_owner', 'not in another workspace''s project', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format('select public.board_update_ticket(%L, %L::jsonb)', v_t, jsonb_build_object('project_id', (select id from public.projects where org_id = isolation_test.id('org_a') limit 1))));
  perform isolation_test.record('projects', 'board_update_ticket', 'j_owner', 'nor moved into one', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format('select public.board_create_ticket(%L, ''Bad source'', '''', ''task'', ''medium'', ''backlog'', null, null, null, null, null, null, null, ''pigeon'')', v_f));
  perform isolation_test.record('projects', 'board_create_ticket', 'j_owner', 'refuses a source that is not offered', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('j_owner', format(v_save, v_f, v_p, v_brand2, 'Diwali', v_editor, null, null, null));
  perform isolation_test.record('projects', 'save_project', 'j_owner', 'changing the project''s brand takes its tasks along', res.state is null
    and exists (select 1 from public.tickets where id = v_t and brand_id = v_brand2 and project_id = v_p), res.msg);
  select * into res from isolation_test.try('j_owner', format('select public.board_update_ticket(%L, %L::jsonb)', v_t, jsonb_build_object('brand_id', v_brand)));
  perform isolation_test.record('projects', 'board_update_ticket', 'j_owner', 'moving a task to another brand takes it out of the project', res.state is null
    and exists (select 1 from public.tickets where id = v_t and brand_id = v_brand and project_id is null), res.msg);
  select * into res from isolation_test.try('j_owner', format('select public.board_update_ticket(%L, %L::jsonb)', v_t, jsonb_build_object('project_id', v_p, 'format', 'Story')));
  perform isolation_test.record('projects', 'board_update_ticket', 'j_owner', 'and back in', res.state is null
    and exists (select 1 from public.tickets where id = v_t and project_id = v_p and brand_id = v_brand2 and format = 'Story'), res.msg);

  -- deleting
  select * into res from isolation_test.try('j_editor', format('select public.delete_project(%L, %L)', v_f, v_p));
  perform isolation_test.record('projects', 'delete_project', 'j_editor', 'an editor cannot delete one', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format('select public.delete_project(%L, %L)', v_f, v_p));
  perform isolation_test.record('projects', 'delete_project', 'b_owner', 'nor another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format('select public.delete_project(%L, %L)', v_f, v_p));
  perform isolation_test.record('projects', 'delete_project', 'j_owner', 'its tasks stay, without a project', res.state is null
    and exists (select 1 from public.tickets where id = v_t and project_id is null and brand_id = v_brand2), res.msg);

  foreach f in array array['public.save_project(uuid,uuid,uuid,text,text,text,text,uuid,uuid,date,date)', 'public.delete_project(uuid,uuid)'] loop
    perform isolation_test.record('projects', split_part(f, '(', 1), 'anon', 'signed-out visitors cannot execute', not has_function_privilege('anon', f, 'execute'));
  end loop;
end;
$$;

-- Subtasks, estimates, time logged and how far along (org F and its people, from the projects rules above) ------------
do $$
declare
  v_f uuid; v_brand uuid; v_brand2 uuid; v_brand3 uuid; v_owner uuid; v_editor uuid; v_viewer uuid; v_p uuid; v_p3 uuid;
  v_main uuid; v_sub uuid; v_other uuid; v_entry uuid; v_owner_entry uuid; v_a_task uuid; res record; f text;
  v_new text := 'select public.board_create_ticket(%L, %L, '''', ''task'', ''medium'', ''backlog'', %L, null, null, null, %L, null, null, null, %L, %L)';
  v_change text := 'select public.board_update_ticket(%L, %L::jsonb)';
  v_log text := 'select public.board_log_time(%L, %L, %L, %L)';
begin
  v_owner := isolation_test.id('j_owner'); v_editor := isolation_test.id('j_editor'); v_viewer := isolation_test.id('j_viewer');
  select id into v_f from public.organizations where slug = 'iso-org-f';
  select id into v_brand from public.brands where org_id = v_f and name <> 'Second brand' limit 1;
  select id into v_brand2 from public.brands where org_id = v_f and name = 'Second brand';
  update public.feature_access set level = 'view' where org_id = v_f and user_id = v_viewer and feature = 'board';
  select id into v_a_task from public.tickets where org_id = isolation_test.id('org_a') and number = 1;
  insert into public.projects (org_id, brand_id, name) values (v_f, v_brand, 'Parts') returning id into v_p;
  select * into res from isolation_test.try('j_owner', format(v_new, v_f, 'Main', v_brand, v_p, null, 120));
  select id into v_main from public.tickets where org_id = v_f and title = 'Main' and estimate_minutes = 120;
  perform isolation_test.record('parts', 'board_create_ticket', 'j_owner', 'positive control: a task with an estimate', res.state is null and v_main is not null, res.msg);

  -- subtasks
  select * into res from isolation_test.try('j_editor', format(v_new, v_f, 'Piece', v_brand2, null, v_main, null));
  select id into v_sub from public.tickets where org_id = v_f and title = 'Piece';
  perform isolation_test.record('parts', 'board_create_ticket', 'j_editor', 'a subtask takes its parent''s brand and project', res.state is null
    and exists (select 1 from public.tickets where id = v_sub and parent_id = v_main and brand_id = v_brand and project_id = v_p), res.msg);
  select * into res from isolation_test.try('j_owner', format(v_new, v_f, 'Deeper', null, null, v_sub, null));
  perform isolation_test.record('parts', 'board_create_ticket', 'j_owner', 'no subtask of a subtask', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format(v_new, v_f, 'Under theirs', null, null, v_a_task, null));
  perform isolation_test.record('parts', 'board_create_ticket', 'j_owner', 'not under another workspace''s task', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format(v_new, v_f, 'Loose', v_brand, null, null, null));
  select id into v_other from public.tickets where org_id = v_f and title = 'Loose';
  foreach f in array array[
    format(v_change, v_main, jsonb_build_object('parent_id', v_other)),
    format(v_change, v_other, jsonb_build_object('parent_id', v_other)),
    format(v_change, v_other, jsonb_build_object('parent_id', v_sub)),
    format(v_change, v_other, jsonb_build_object('parent_id', v_a_task)),
    format(v_change, v_sub, jsonb_build_object('brand_id', v_brand2)),
    format(v_change, v_sub, jsonb_build_object('project_id', null))
  ] loop
    select * into res from isolation_test.try('j_owner', f);
    perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'refuses a loop, a second level, another workspace, and moving a subtask away from its parent', res.state = '22023', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('j_owner', format(v_change, v_other, jsonb_build_object('parent_id', v_main)));
  perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'an existing task can become a subtask', res.state is null
    and exists (select 1 from public.tickets where id = v_other and parent_id = v_main and project_id = v_p and brand_id = v_brand), res.msg);
  select * into res from isolation_test.try('j_owner', format(v_change, v_other, jsonb_build_object('parent_id', null)));
  perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'and stand on its own again', res.state is null
    and exists (select 1 from public.tickets where id = v_other and parent_id is null and project_id = v_p), res.msg);
  select * into res from isolation_test.try('j_owner', format(v_change, v_main, jsonb_build_object('brand_id', v_brand2)));
  perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'moving the parent''s brand takes its subtasks', res.state is null
    and exists (select 1 from public.tickets where id = v_sub and brand_id = v_brand2 and project_id is null and parent_id = v_main), res.msg);
  select * into res from isolation_test.try('j_owner', format(v_change, v_main, jsonb_build_object('project_id', v_p)));
  perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'so does moving it into a project', res.state is null
    and exists (select 1 from public.tickets where id = v_sub and brand_id = v_brand and project_id = v_p), res.msg);
  select * into res from isolation_test.try('j_owner', format('select public.save_project(%L, %L, %L, ''Parts'', '''', '''', ''active'', null, null, null, null)', v_f, v_p, v_brand2));
  perform isolation_test.record('parts', 'save_project', 'j_owner', 'a project''s new brand reaches tasks and subtasks', res.state is null
    and (select count(*) from public.tickets where id in (v_main, v_sub) and brand_id = v_brand2 and project_id = v_p) = 2, res.msg);

  -- a deleted brand does not empty its projects
  insert into public.brands (org_id, name) values (v_f, 'Passing brand') returning id into v_brand3;
  select * into res from isolation_test.try('j_owner', format('select public.save_project(%L, %L, %L, ''Parts'', '''', '''', ''active'', null, null, null, null)', v_f, v_p, v_brand3));
  delete from public.brands where id = v_brand3;
  perform isolation_test.record('parts', 'brands', 'postgres', 'deleting a brand leaves its tasks in their project',
    (select count(*) from public.tickets where id in (v_main, v_sub) and brand_id is null and project_id = v_p) = 2);

  -- estimate and how far along
  select * into res from isolation_test.try('j_owner', format(v_change, v_main, '{"estimate_minutes": 90, "progress": 40}'));
  perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'sets the estimate and how far along', res.state is null
    and exists (select 1 from public.tickets where id = v_main and estimate_minutes = 90 and progress = 40), res.msg);
  foreach f in array array['{"progress": 101}', '{"progress": -1}', '{"estimate_minutes": 0}', '{"estimate_minutes": 60001}'] loop
    select * into res from isolation_test.try('j_owner', format(v_change, v_main, f));
    perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'refuses ' || f, res.state = '23514', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('j_editor', format(v_change, v_main, '{"progress": 90}'));
  perform isolation_test.record('parts', 'board_update_ticket', 'j_editor', 'not on someone else''s task', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format(v_change, v_main, '{"logged_minutes": 5}'));
  perform isolation_test.record('parts', 'board_update_ticket', 'j_owner', 'the total cannot be typed in', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));

  -- time
  select * into res from isolation_test.try('j_editor', format(v_log, v_main, 90, current_date, 'first cut'));
  select id into v_entry from public.ticket_time where ticket_id = v_main and user_id = v_editor and minutes = 90;
  perform isolation_test.record('parts', 'board_log_time', 'j_editor', 'an editor logs their own time', res.state is null and v_entry is not null
    and (select logged_minutes from public.tickets where id = v_main) = 90, res.msg);
  select * into res from isolation_test.try('j_owner', format(v_log, v_main, 30, current_date, ''));
  select id into v_owner_entry from public.ticket_time where ticket_id = v_main and user_id = v_owner;
  perform isolation_test.record('parts', 'board_log_time', 'j_owner', 'times add up', res.state is null and (select logged_minutes from public.tickets where id = v_main) = 120, res.msg);
  foreach f in array array['j_viewer', 'b_owner', 'anon'] loop
    select * into res from isolation_test.try(f, format(v_log, v_main, 10, current_date, ''));
    perform isolation_test.record('parts', 'board_log_time', f, 'cannot log time', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  foreach f in array array[
    format(v_log, v_main, 0, current_date, ''), format(v_log, v_main, 1441, current_date, ''), format(v_log, v_main, 10, current_date + 5, '')
  ] loop
    select * into res from isolation_test.try('j_owner', f);
    perform isolation_test.record('parts', 'board_log_time', 'j_owner', 'refuses nothing, more than a day, and the future', res.state = '22023', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  foreach f in array array[
    format('insert into public.ticket_time (org_id, ticket_id, minutes, day) values (%L, %L, 5, current_date)', v_f, v_main),
    format('update public.ticket_time set minutes = 1 where org_id = %L', v_f),
    format('delete from public.ticket_time where org_id = %L', v_f)
  ] loop
    select * into res from isolation_test.try('j_owner', f);
    perform isolation_test.record('parts', 'ticket_time', 'j_owner', 'no direct writes: ' || left(f, 20), res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  perform isolation_test.record('parts', 'ticket_time', 'j_viewer', 'board view can read the entries',
    isolation_test.count_as('j_viewer', format('select count(*) from public.ticket_time where org_id = %L', v_f)) = 2);
  perform isolation_test.record('parts', 'ticket_time', 'b_owner', 'another workspace reads none',
    isolation_test.count_as('b_owner', format('select count(*) from public.ticket_time where org_id = %L', v_f)) = 0);
  foreach f in array array['j_editor', 'b_owner', 'j_viewer'] loop
    select * into res from isolation_test.try(f, format('select public.board_delete_time(%L)', v_owner_entry));
    perform isolation_test.record('parts', 'board_delete_time', f, 'cannot remove someone else''s time', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('j_editor', format('select public.board_delete_time(%L)', v_entry));
  perform isolation_test.record('parts', 'board_delete_time', 'j_editor', 'removes their own, and the total drops', res.state is null
    and (select logged_minutes from public.tickets where id = v_main) = 30, res.msg);

  -- deleting the parent keeps the subtasks
  select * into res from isolation_test.try('j_owner', format('select public.board_delete_ticket(%L)', v_main));
  perform isolation_test.record('parts', 'board_delete_ticket', 'j_owner', 'its subtasks stay as tasks, its time goes', res.state is null
    and exists (select 1 from public.tickets where id = v_sub and parent_id is null)
    and not exists (select 1 from public.ticket_time where ticket_id = v_main), res.msg);

  foreach f in array array['public.board_log_time(uuid,integer,date,text)', 'public.board_delete_time(uuid)'] loop
    perform isolation_test.record('parts', split_part(f, '(', 1), 'anon', 'signed-out visitors cannot execute', not has_function_privilege('anon', f, 'execute'));
  end loop;

  -- when work begins
  select * into res from isolation_test.try('j_owner', format('select public.board_create_ticket(%L, ''Planned'', '''', ''task'', ''medium'', ''backlog'', null, null, null, ''2027-01-10'', p_start => ''2027-01-05'')', v_f));
  select id into v_other from public.tickets where org_id = v_f and title = 'Planned';
  perform isolation_test.record('planning', 'board_create_ticket', 'j_owner', 'positive control: a task with a start date', res.state is null
    and exists (select 1 from public.tickets where id = v_other and start_date = '2027-01-05' and due_date = '2027-01-10'), res.msg);
  select * into res from isolation_test.try('j_owner', format('select public.board_create_ticket(%L, ''Backwards'', '''', ''task'', ''medium'', ''backlog'', null, null, null, ''2027-01-01'', p_start => ''2027-01-02'')', v_f));
  perform isolation_test.record('planning', 'board_create_ticket', 'j_owner', 'work cannot begin after it is due', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array['{"start_date": "2027-01-11"}', '{"due_date": "2027-01-04"}'] loop
    select * into res from isolation_test.try('j_owner', format(v_change, v_other, f));
    perform isolation_test.record('planning', 'board_update_ticket', 'j_owner', 'refuses ' || f, res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('j_owner', format(v_change, v_other, '{"start_date": "2027-02-01", "due_date": "2027-02-03"}'));
  perform isolation_test.record('planning', 'board_update_ticket', 'j_owner', 'both dates move together', res.state is null
    and exists (select 1 from public.tickets where id = v_other and start_date = '2027-02-01' and due_date = '2027-02-03'), res.msg);
  select * into res from isolation_test.try('j_viewer', format(v_change, v_other, '{"start_date": null}'));
  perform isolation_test.record('planning', 'board_update_ticket', 'j_viewer', 'view access cannot change it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format(v_change, v_other, '{"start_date": null}'));
  perform isolation_test.record('planning', 'board_update_ticket', 'b_owner', 'nor can another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
end;
$$;

-- Versions of a task's work, delivery, the link to a post, and earlier pictures (org F again) ---------------------------
do $$
declare
  v_f uuid; v_brand uuid; v_owner uuid; v_editor uuid; v_viewer uuid; v_t uuid; v_t2 uuid; v_v1 uuid; v_v2 uuid; v_v3 uuid;
  v_item uuid; v_a_item uuid; v_count int; v_file uuid; res record; f text;
  v_p1 text; v_p2 text; v_video text; v_foreign text; v_wrong text;
  v_add text := 'select public.board_add_version(%L, %L, array[%L]::text[], array[''work.png'']::text[], %L)';
  v_move text := 'select public.board_move_ticket(%L, %L, null, %L)';
begin
  v_owner := isolation_test.id('j_owner'); v_editor := isolation_test.id('j_editor'); v_viewer := isolation_test.id('j_viewer');
  select id into v_f from public.organizations where slug = 'iso-org-f';
  select id into v_brand from public.brands where org_id = v_f order by created_at limit 1;
  v_p1 := 'org/' || v_f || '/brand/none/ticket-file/one.png';
  v_p2 := 'org/' || v_f || '/brand/none/ticket-file/two.png';
  v_video := 'org/' || v_f || '/brand/none/ticket-video/clip.mp4';
  v_wrong := 'org/' || v_f || '/brand/none/post-image/post.png';
  v_foreign := 'org/' || isolation_test.id('org_a') || '/brand/none/ticket-file/theirs.png';
  insert into public.media_assets (org_id, path, kind, content_type, size_bytes) values
    (v_f, v_p1, 'ticket-file', 'image/png', 100), (v_f, v_p2, 'ticket-file', 'image/png', 100), (v_f, v_video, 'ticket-video', 'video/mp4', 100000000),
    (v_f, v_wrong, 'post-image', 'image/png', 100), (isolation_test.id('org_a'), v_foreign, 'ticket-file', 'image/png', 100);
  select * into res from isolation_test.try('j_owner', format('select public.board_create_ticket(%L, ''Banner'', '''', ''design'', ''medium'', ''in_progress'', null, %L, %L, null)', v_f, v_editor, v_owner));
  select id into v_t from public.tickets where org_id = v_f and title = 'Banner';
  select * into res from isolation_test.try('j_owner', format('select public.board_create_ticket(%L, ''Not theirs'', '''', ''design'', ''medium'', ''in_progress'', null, %L, %L, null)', v_f, v_owner, v_owner));
  select id into v_t2 from public.tickets where org_id = v_f and title = 'Not theirs';

  -- who may add one, and with what
  foreach f in array array['j_viewer', 'b_owner', 'anon'] loop
    select * into res from isolation_test.try(f, format(v_add, v_t, '', v_p1, false));
    perform isolation_test.record('versions', 'board_add_version', f, 'cannot add a version', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('j_editor', format(v_add, v_t2, '', v_p1, false));
  perform isolation_test.record('versions', 'board_add_version', 'j_editor', 'not on someone else''s task', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array[v_foreign, v_wrong, 'org/' || v_f || '/brand/none/ticket-file/never.png'] loop
    select * into res from isolation_test.try('j_editor', format(v_add, v_t, '', f, false));
    perform isolation_test.record('versions', 'board_add_version', 'j_editor', 'only an uploaded task file of this workspace', res.state = '22023', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  select * into res from isolation_test.try('j_editor', format('select public.board_add_version(%L, '''', ''{}''::text[], ''{}''::text[], false)', v_t));
  perform isolation_test.record('versions', 'board_add_version', 'j_editor', 'needs a file', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('j_editor', format(v_add, v_t, 'first cut', v_p1, true));
  select id into v_v1 from public.ticket_versions where ticket_id = v_t and number = 1;
  perform isolation_test.record('versions', 'board_add_version', 'j_editor', 'positive control: V1, sent to be checked', res.state is null and v_v1 is not null
    and exists (select 1 from public.tickets where id = v_t and status = 'in_review')
    and exists (select 1 from public.ticket_attachments where version_id = v_v1 and path = v_p1 and name = 'work.png'), res.msg);

  -- the checker's decision is written on the version
  select * into res from isolation_test.try('j_owner', format(v_move, v_t, 'in_progress', 'bigger logo'));
  perform isolation_test.record('versions', 'ticket_versions', 'j_owner', 'sending back marks the version, with the note', res.state is null
    and exists (select 1 from public.ticket_versions where id = v_v1 and decision = 'sent_back' and decision_note = 'bigger logo' and decided_by = v_owner), res.msg);
  select * into res from isolation_test.try('j_editor', format(v_add, v_t, 'bigger', v_p2, true));
  select id into v_v2 from public.ticket_versions where ticket_id = v_t and number = 2;
  perform isolation_test.record('versions', 'board_add_version', 'j_editor', 'the next one is V2', res.state is null and v_v2 is not null, res.msg);

  select * into res from isolation_test.try('j_owner', format('select public.board_deliver_ticket(%L, true)', v_t));
  perform isolation_test.record('versions', 'board_deliver_ticket', 'j_owner', 'nothing is delivered before it is accepted', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format(v_move, v_t, 'done', null));
  perform isolation_test.record('versions', 'ticket_versions', 'j_owner', 'accepting marks the newest, and the earlier stays sent back', res.state is null
    and exists (select 1 from public.ticket_versions where id = v_v2 and decision = 'accepted')
    and exists (select 1 from public.ticket_versions where id = v_v1 and decision = 'sent_back'), res.msg);
  select * into res from isolation_test.try('j_editor', format(v_add, v_t, '', v_video, false));
  perform isolation_test.record('versions', 'board_add_version', 'j_editor', 'finished work takes no more versions', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array['j_editor', 'j_viewer', 'b_owner', 'anon'] loop
    select * into res from isolation_test.try(f, format('select public.board_deliver_ticket(%L, true)', v_t));
    perform isolation_test.record('versions', 'board_deliver_ticket', f, 'cannot deliver', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('j_owner', format('select public.board_deliver_ticket(%L, true)', v_t));
  perform isolation_test.record('versions', 'board_deliver_ticket', 'j_owner', 'the checker delivers', res.state is null
    and exists (select 1 from public.tickets where id = v_t and delivered_at is not null and delivered_by = v_owner), res.msg);
  select * into res from isolation_test.try('j_owner', format(v_move, v_t, 'in_progress', null));
  perform isolation_test.record('versions', 'tickets', 'j_owner', 'reopening takes the delivery back and keeps the history', res.state is null
    and exists (select 1 from public.tickets where id = v_t and delivered_at is null and delivered_by is null)
    and exists (select 1 from public.ticket_versions where id = v_v2 and decision = 'accepted'), res.msg);

  -- videos, removing, and feedback
  select * into res from isolation_test.try('j_editor', format(v_add, v_t, 'as a clip', v_video, false));
  select id into v_v3 from public.ticket_versions where ticket_id = v_t and number = 3;
  perform isolation_test.record('versions', 'board_add_version', 'j_editor', 'a video is a version too', res.state is null and v_v3 is not null
    and exists (select 1 from public.tickets where id = v_t and status = 'in_progress'), res.msg);
  select id into v_file from public.ticket_attachments where version_id = v_v3;
  select * into res from isolation_test.try('j_owner', format('select public.board_remove_attachment(%L)', v_file));
  perform isolation_test.record('versions', 'board_remove_attachment', 'j_owner', 'a version''s file stays with it', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_owner', format('select public.board_delete_version(%L)', v_v2));
  perform isolation_test.record('versions', 'board_delete_version', 'j_owner', 'a decided version is kept', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  foreach f in array array['j_viewer', 'b_owner', 'anon'] loop
    select * into res from isolation_test.try(f, format('select public.board_delete_version(%L)', v_v3));
    perform isolation_test.record('versions', 'board_delete_version', f, 'cannot remove one', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('j_editor', format('select public.board_add_comment(%L, ''about V1'', ''{}''::uuid[], %L)', v_t, v_v1));
  perform isolation_test.record('versions', 'board_add_comment', 'j_editor', 'feedback on a version', res.state is null
    and exists (select 1 from public.ticket_comments where ticket_id = v_t and version_id = v_v1), res.msg);
  select * into res from isolation_test.try('j_owner', format('select public.board_add_comment(%L, ''wrong task'', ''{}''::uuid[], %L)', v_t2, v_v1));
  perform isolation_test.record('versions', 'board_add_comment', 'j_owner', 'not on another task''s version', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_editor', format('select public.board_delete_version(%L)', v_v3));
  perform isolation_test.record('versions', 'board_delete_version', 'j_editor', 'a wrong upload can be removed', res.state is null
    and not exists (select 1 from public.ticket_attachments where id = v_file), res.msg);
  select * into res from isolation_test.try('j_owner', format('insert into public.ticket_versions (org_id, ticket_id, number) values (%L, %L, 9)', v_f, v_t));
  perform isolation_test.record('versions', 'ticket_versions', 'j_owner', 'no direct writes', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('versions', 'ticket_versions', 'j_viewer', 'board view reads them',
    isolation_test.count_as('j_viewer', format('select count(*) from public.ticket_versions where ticket_id = %L', v_t)) = 2);

  -- a task's post
  insert into public.content_items (org_id, brand_id, type, title) values (v_f, v_brand, 'image', 'Banner post') returning id into v_item;
  select id into v_a_item from public.content_items where org_id = isolation_test.id('org_a') limit 1;
  select * into res from isolation_test.try('j_editor', format('select public.board_link_creative(%L, %L)', v_t, v_item));
  perform isolation_test.record('versions', 'board_link_creative', 'j_editor', 'a task names its post', res.state is null
    and exists (select 1 from public.tickets where id = v_t and content_item_id = v_item), res.msg);
  select * into res from isolation_test.try('j_owner', format('select public.board_link_creative(%L, %L)', v_t, v_a_item));
  perform isolation_test.record('versions', 'board_link_creative', 'j_owner', 'never another workspace''s post', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('j_viewer', format('select public.board_link_creative(%L, null)', v_t));
  perform isolation_test.record('versions', 'board_link_creative', 'j_viewer', 'view access cannot change it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));

  -- replaced pictures are kept
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values
    (v_f, v_item, 0, 'image', 'org/' || v_f || '/first-a.jpg'), (v_f, v_item, 1, 'image', 'org/' || v_f || '/first-b.jpg');
  delete from public.content_item_media where content_item_id = v_item;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path) values (v_f, v_item, 0, 'image', 'org/' || v_f || '/second.jpg');
  delete from public.content_item_media where content_item_id = v_item;
  select count(*) into v_count from public.content_media_history where content_item_id = v_item;
  perform isolation_test.record('versions', 'content_media_history', 'postgres', 'each replaced set is numbered and kept', v_count = 3
    and (select count(*) from public.content_media_history where content_item_id = v_item and number = 1) = 2
    and (select path from public.content_media_history where content_item_id = v_item and number = 2) like '%second.jpg', v_count::text);
  delete from public.content_items where id = v_item;
  perform isolation_test.record('versions', 'content_media_history', 'postgres', 'deleting the post takes its history, and the task stays',
    not exists (select 1 from public.content_media_history where content_item_id = v_item)
    and exists (select 1 from public.tickets where id = v_t and content_item_id is null and org_id = v_f));
end;
$$;

-- The app reads "my workspaces" by following memberships -> organizations. A table whose key holds a foreign key to both
-- is read by the API as a second path, and that request then fails on every page. ---------------------------------
do $$
declare v_found text;
begin
  select string_agg(distinct a.conrelid::regclass::text, ', ') into v_found
  from pg_constraint a
  join pg_constraint b on b.conrelid = a.conrelid and b.contype = 'f' and b.confrelid = 'public.organizations'::regclass
  join pg_constraint k on k.conrelid = a.conrelid and k.contype = 'p'
  where a.contype = 'f' and a.confrelid = 'public.memberships'::regclass and a.conkey <@ k.conkey and b.conkey <@ k.conkey;
  perform isolation_test.record('catalogue', 'memberships-organizations', '-', 'only one path between them', v_found is null, v_found);
end;
$$;

-- Deleting a whole workspace leaves nothing of it behind, in any table, and touches no other workspace.
-- Org A has a row in every table by now, which is what makes this worth running. Keep it LAST: it removes org A.
do $$
declare
  r record; v_a uuid := isolation_test.id('org_a'); v_b uuid := isolation_test.id('org_b'); v_n int; v_before int; res record;
  v_secrets uuid[]; v_b_counts jsonb := '{}'::jsonb;
begin
  select array_agg(x) into v_secrets from (
    select access_secret_id as x from public.social_account_credentials where org_id = v_a
    union all select refresh_secret_id from public.social_account_credentials where org_id = v_a
    union all select user_token_secret_id from public.oauth_pending_pages where org_id = v_a
    union all select secret_id from public.blog_sites where org_id = v_a
  ) s where x is not null;
  select count(*) into v_n from vault.secrets where id = any (v_secrets);
  perform isolation_test.record('workspace', 'vault', 'postgres', 'org A has stored logins to remove', v_n >= 1, 'secrets=' || v_n);

  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped
           where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'audit_log'
  loop
    execute format('select count(*) from public.%I where org_id = $1', r.relname) into v_n using v_b;
    v_b_counts := v_b_counts || jsonb_build_object(r.relname, v_n);
  end loop;

  update public.organizations set status = 'suspended', suspended_reason = 'deletion',
         deletion_requested_at = now() - interval '31 days', deletion_scheduled_for = now() - interval '1 day' where id = v_a;
  update public.subscriptions set cancel_requested = true where org_id = v_a;
  select * into res from isolation_test.try('postgres', format('select public.begin_workspace_deletion(%L)', v_a));
  perform isolation_test.record('workspace', 'begin_workspace_deletion', 'postgres', 'org A claimed', res.state is null, coalesce(res.msg, 'ok'));
  select * into res from isolation_test.try('postgres', format('select public.finalize_workspace_deletion(%L, 0)', v_a));
  perform isolation_test.record('workspace', 'finalize_workspace_deletion', 'postgres', 'a workspace with every kind of record can be deleted', res.state is null, coalesce(res.msg, 'ok'));

  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped
           where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('select count(*) from public.%I where org_id = $1', r.relname) into v_n using v_a;
    perform isolation_test.record('workspace', r.relname, 'postgres', 'nothing left after deletion', v_n = 0, 'rows=' || v_n);
    if r.relname <> 'audit_log' then
      execute format('select count(*) from public.%I where org_id = $1', r.relname) into v_n using v_b;
      v_before := (v_b_counts ->> r.relname)::int;
      perform isolation_test.record('workspace', r.relname, 'postgres', 'other workspaces untouched', v_n = v_before, v_before || ' -> ' || v_n);
    end if;
  end loop;
  select count(*) into v_n from vault.secrets where id = any (v_secrets);
  perform isolation_test.record('workspace', 'vault', 'postgres', 'stored logins are removed with the workspace', v_n = 0, 'secrets=' || v_n);
end;
$$;

-- Ask AI: private chats, the customer's credits charged exactly (the spare part carried), and the limits.
do $$
declare
  v_g uuid; v_owner uuid; v_editor uuid; v_viewer uuid; v_chat uuid; v_q uuid; v_answer uuid; v_answer2 uuid; v_chat2 uuid;
  v_n int; v_charged int; v_balance int; v_carry numeric; v_paths text[]; v_file jsonb; f text; res record; v_foreign uuid; v_project uuid;
  v_ask text := 'select * from public.ai_chat_start(%L, %L, %L, null, null, %L, ''low'', %L, %L::jsonb, %s, %s, 10)';
  v_finish text := 'select public.ai_chat_finish(%L, %L, %L, null, ''[]''::jsonb, 100, 0, 0, 20, %s, 100)';
begin
  insert into isolation_test.ids values ('ask_owner', 'ab000000-0000-0000-0000-000000000001'), ('ask_editor', 'ab000000-0000-0000-0000-000000000002'), ('ask_viewer', 'ab000000-0000-0000-0000-000000000003');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', k || '@isolation.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
    from isolation_test.ids where k like 'ask\_%';
  v_owner := isolation_test.id('ask_owner'); v_editor := isolation_test.id('ask_editor'); v_viewer := isolation_test.id('ask_viewer');
  select * into res from isolation_test.try('ask_owner', $q$select public.create_organization('Org Ask','iso-org-ask')$q$);
  if res.state is not null then raise exception 'seed failed (Ask AI): %', res.msg; end if;
  select id into v_g from public.organizations where slug = 'iso-org-ask';
  insert into public.memberships (org_id, user_id, role) values (v_g, v_editor, 'editor'), (v_g, v_viewer, 'viewer');
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'grant', 100, 'fixture');
  select coalesce(sum(amount), 0) into v_balance from public.credit_ledger where org_id = v_g;

  -- the server's functions are not for signed-in people
  foreach f in array array[
    format(v_ask, v_g, v_editor, null, 'gpt-6-luna', 'hi', '[]', 5, 100),
    format(v_finish, gen_random_uuid(), 'done', 'x', 0),
    'select public.ai_chat_rescue(10)']
  loop
    select * into res from isolation_test.try('ask_owner', f);
    perform isolation_test.record('ask_ai', 'functions', 'ask_owner', 'server-only function refused: ' || split_part(f, '(', 1), res.state = '42501', coalesce(res.msg, 'ALLOWED'));
  end loop;

  -- who may ask
  select * into res from isolation_test.try('postgres', format(v_ask, v_g, v_viewer, null, 'gpt-6-luna', 'hi', '[]', 5, 100));
  perform isolation_test.record('ask_ai', 'ai_chat_start', 'ask_viewer', 'viewers do not spend credits', res.msg = 'VIEWER', coalesce(res.msg, 'ALLOWED'));
  select * into res from isolation_test.try('postgres', format(v_ask, v_g, isolation_test.id('b_owner'), null, 'gpt-6-luna', 'hi', '[]', 5, 100));
  perform isolation_test.record('ask_ai', 'ai_chat_start', 'b_owner', 'refused for a non-member', res.msg = 'NOT_MEMBER', coalesce(res.msg, 'ALLOWED'));

  -- not enough credits leaves nothing behind
  select * into res from isolation_test.try('postgres', format(v_ask, v_g, v_editor, null, 'gpt-6-luna', 'too dear', '[]', v_balance + 1, 100));
  perform isolation_test.record('ask_ai', 'ai_chat_start', 'ask_editor', 'refused without the credits, and nothing is left behind',
    res.msg like 'INSUFFICIENT_CREDITS%' and not exists (select 1 from public.ai_chats where org_id = v_g), coalesce(res.msg, 'ALLOWED'));

  select chat_id, question_id, answer_id into v_chat, v_q, v_answer
    from public.ai_chat_start(v_g, v_editor, null, null, null, 'gpt-6-luna', 'low', E'  What is\n due?  ', '[]', 5, 100, 10);
  perform isolation_test.record('ask_ai', 'ai_chat_start', 'ask_editor', 'positive control: chat, question, waiting answer and a hold',
    (select title from public.ai_chats where id = v_chat) = 'What is due?'
    and (select count(*) from public.ai_chat_messages where chat_id = v_chat) = 2
    and (select sum(amount) from public.credit_ledger where org_id = v_g) = v_balance - 5);
  select * into res from isolation_test.try('postgres', format(v_ask, v_g, v_editor, v_chat, 'gpt-6-luna', 'again', '[]', 5, 100));
  perform isolation_test.record('ask_ai', 'ai_chat_start', 'ask_editor', 'one answer at a time in a chat', res.msg = 'BUSY', coalesce(res.msg, 'ALLOWED'));

  -- private to the person who started it
  perform isolation_test.record('ask_ai', 'ai_chats', 'ask_editor', 'reads their own chat',
    isolation_test.count_as('ask_editor', format('select count(*)::int from public.ai_chat_messages where chat_id = %L', v_chat)) = 2);
  foreach f in array array['ask_owner', 'ask_viewer', 'b_owner'] loop
    perform isolation_test.record('ask_ai', 'ai_chats', f, 'cannot read a colleague''s chat',
      isolation_test.count_as(f, format('select count(*)::int from public.ai_chats where id = %L', v_chat)) = 0
      and isolation_test.count_as(f, format('select count(*)::int from public.ai_chat_messages where chat_id = %L', v_chat)) = 0);
  end loop;
  foreach f in array array['select cost_usd from public.ai_chat_messages', 'select carry_credits from public.ai_chat_settings', 'select input_tokens from public.ai_chat_messages'] loop
    select * into res from isolation_test.try('ask_editor', f);
    perform isolation_test.record('ask_ai', 'columns', 'ask_editor', 'our cost is not readable: ' || f, res.state = '42501', coalesce(res.msg, 'ALLOWED'));
  end loop;
  select * into res from isolation_test.try('ask_owner', format('select public.ai_chat_stop(%L)', v_answer));
  perform isolation_test.record('ask_ai', 'ai_chat_stop', 'ask_owner', 'cannot stop a colleague''s answer', not (select stop_requested from public.ai_chat_messages where id = v_answer));
  select * into res from isolation_test.try('ask_editor', format('select public.ai_chat_stop(%L)', v_answer));
  perform isolation_test.record('ask_ai', 'ai_chat_stop', 'ask_editor', 'stops their own', (select stop_requested from public.ai_chat_messages where id = v_answer), res.msg);

  -- money: whole credits only, the rest carried
  select public.ai_chat_finish(v_answer, 'done', 'Two tasks.', null, '[{"label":"Board","href":"/board"}]', 100, 0, 0, 20, 0.0042, 100) into v_charged;
  select carry_credits into v_carry from public.ai_chat_settings where org_id = v_g;
  perform isolation_test.record('ask_ai', 'ai_chat_finish', 'postgres', 'under a credit: nothing deducted, the part is carried',
    v_charged = 0 and v_carry = 0.42 and (select sum(amount) from public.credit_ledger where org_id = v_g) = v_balance, 'charged=' || v_charged || ' carry=' || v_carry);
  select public.ai_chat_finish(v_answer, 'done', 'again', null, '[]', 1, 0, 0, 1, 5, 100) into v_charged;
  perform isolation_test.record('ask_ai', 'ai_chat_finish', 'postgres', 'finishes once only', v_charged = 0 and (select body from public.ai_chat_messages where id = v_answer) = 'Two tasks.');

  select answer_id into v_answer from public.ai_chat_start(v_g, v_editor, v_chat, null, null, 'gpt-6-luna', 'low', 'more', '[]', 5, 100, 10);
  select public.ai_chat_finish(v_answer, 'done', 'ok', null, '[]', 100, 0, 0, 20, 0.0071, 100) into v_charged;
  select carry_credits into v_carry from public.ai_chat_settings where org_id = v_g;
  perform isolation_test.record('ask_ai', 'ai_chat_finish', 'postgres', 'the carried part is charged when it makes a whole credit',
    v_charged = 1 and v_carry = 0.13 and (select sum(amount) from public.credit_ledger where org_id = v_g) = v_balance - 1
    and exists (select 1 from public.ai_usage where job_id = v_answer and credits = 1 and cost_usd = 0.0071 and user_id = v_editor), 'charged=' || v_charged || ' carry=' || v_carry);
  v_balance := v_balance - 1;

  select answer_id into v_answer from public.ai_chat_start(v_g, v_editor, v_chat, null, null, 'gpt-6-luna', 'low', 'fail', '[]', 7, 100, 10);
  select public.ai_chat_finish(v_answer, 'failed', '', 'The model did not answer.', '[]', 100, 0, 0, 0, 0.5, 100) into v_charged;
  perform isolation_test.record('ask_ai', 'ai_chat_finish', 'postgres', 'a failed answer costs nothing',
    v_charged = 0 and (select sum(amount) from public.credit_ledger where org_id = v_g) = v_balance, 'charged=' || v_charged);

  select answer_id into v_answer from public.ai_chat_start(v_g, v_editor, v_chat, null, null, 'gpt-6-luna', 'low', 'big', '[]', 2, 100, 10);
  select public.ai_chat_finish(v_answer, 'stopped', 'part', null, '[]', 100, 0, 0, 20, 0.5, 100) into v_charged;
  perform isolation_test.record('ask_ai', 'ai_chat_finish', 'postgres', 'never more than was held',
    v_charged = 2 and (select sum(amount) from public.credit_ledger where org_id = v_g) = v_balance - 2, 'charged=' || v_charged);
  v_balance := v_balance - 2;

  -- files: only ones uploaded for chat in this workspace
  foreach f in array array[
    'org/' || isolation_test.id('org_a') || '/brand/none/chat-file/11111111-1111-4111-8111-111111111111.png',
    'org/' || v_g || '/brand/none/logo/11111111-1111-4111-8111-111111111111.png',
    'org/' || v_g || '/brand/none/chat-file/../../secret.png']
  loop
    v_file := jsonb_build_array(jsonb_build_object('path', f, 'name', 'x.png', 'contentType', 'image/png', 'size', 10));
    select * into res from isolation_test.try('postgres', format(v_ask, v_g, v_editor, v_chat, 'gpt-6-luna', 'look', v_file, 1, 100));
    perform isolation_test.record('ask_ai', 'ai_chat_start', 'ask_editor', 'refuses a file from elsewhere', res.msg = 'BAD_FILE', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  v_file := jsonb_build_array(jsonb_build_object('path', 'org/' || v_g || '/brand/none/chat-file/11111111-1111-4111-8111-111111111111.png', 'name', 'shot.png', 'contentType', 'image/png', 'size', 10));
  select answer_id into v_answer from public.ai_chat_start(v_g, v_editor, v_chat, null, null, 'gpt-6-luna', 'low', '', v_file, 1, 100, 10);
  perform isolation_test.record('ask_ai', 'ai_chat_files', 'postgres', 'a file alone is a question',
    (select count(*) from public.ai_chat_files where chat_id = v_chat) = 1);

  -- nothing can be deleted from under a waiting answer, and one that never ends is closed
  select * into res from isolation_test.try('ask_editor', format('select public.ai_chat_delete(%L)', v_chat));
  perform isolation_test.record('ask_ai', 'ai_chat_delete', 'ask_editor', 'not while an answer is being written', res.msg = 'BUSY', coalesce(res.msg, 'DELETED'));
  select public.ai_chat_rescue(10) into v_n;
  perform isolation_test.record('ask_ai', 'ai_chat_rescue', 'postgres', 'leaves a fresh one alone', (select status from public.ai_chat_messages where id = v_answer) = 'pending');
  update public.ai_chat_messages set created_at = now() - interval '11 minutes' where id = v_answer;
  select public.ai_chat_rescue(10) into v_n;
  perform isolation_test.record('ask_ai', 'ai_chat_rescue', 'postgres', 'closes a stuck one and returns the hold',
    v_n >= 1 and (select status from public.ai_chat_messages where id = v_answer) = 'failed'
    and (select sum(amount) from public.credit_ledger where org_id = v_g) = v_balance, 'n=' || v_n);

  -- the daily limit
  select * into res from isolation_test.try('postgres', format(v_ask, v_g, v_editor, v_chat, 'gpt-6-luna', 'one more', '[]', 1, 1));
  perform isolation_test.record('ask_ai', 'ai_chat_start', 'ask_editor', 'daily limit holds', res.msg = 'DAILY_LIMIT', coalesce(res.msg, 'ALLOWED'));

  -- which models the workspace may use
  foreach f in array array['ask_editor', 'ask_viewer', 'b_owner', 'anon'] loop
    select * into res from isolation_test.try(f, format('select public.ai_chat_set_models(%L, array[''gpt-6-luna''])', v_g));
    perform isolation_test.record('ask_ai', 'ai_chat_set_models', f, 'only owners and admins choose', res.state = '42501', coalesce(res.msg, 'ALLOWED'));
  end loop;
  select * into res from isolation_test.try('ask_owner', format('select public.ai_chat_set_models(%L, array[''gpt-6-luna''])', v_g));
  perform isolation_test.record('ask_ai', 'ai_chat_set_models', 'ask_owner', 'positive control, and it is logged', res.state is null
    and exists (select 1 from public.audit_log where org_id = v_g and action = 'ask_ai.models_changed'), res.msg);
  select * into res from isolation_test.try('postgres', format(v_ask, v_g, v_editor, v_chat, 'claude-opus-5-6', 'hi', '[]', 1, 100));
  perform isolation_test.record('ask_ai', 'ai_chat_start', 'ask_editor', 'a model that is not allowed is refused', res.msg = 'MODEL_NOT_ALLOWED', coalesce(res.msg, 'ALLOWED'));

  -- changing and removing one's own chat
  foreach f in array array['ask_owner', 'b_owner'] loop
    select * into res from isolation_test.try(f, format('select public.ai_chat_update(%L, ''taken'', true, false, null)', v_chat));
    perform isolation_test.record('ask_ai', 'ai_chat_update', f, 'cannot rename a colleague''s chat', res.state = 'P0002', coalesce(res.msg, 'ALLOWED'));
    select * into res from isolation_test.try(f, format('select public.ai_chat_delete(%L)', v_chat));
    perform isolation_test.record('ask_ai', 'ai_chat_delete', f, 'cannot delete a colleague''s chat', res.state = 'P0002', coalesce(res.msg, 'ALLOWED'));
  end loop;
  select id into v_foreign from public.projects where org_id <> v_g limit 1;
  select * into res from isolation_test.try('ask_editor', format('select public.ai_chat_update(%L, ''Deadlines'', true, true, %L)', v_chat, v_foreign));
  perform isolation_test.record('ask_ai', 'ai_chat_update', 'ask_editor', 'not into another workspace''s project', v_foreign is not null and res.state = 'P0002', coalesce(res.msg, 'ALLOWED'));
  insert into public.projects (org_id, name) values (v_g, 'Ask project') returning id into v_project;
  select * into res from isolation_test.try('ask_editor', format('select public.ai_chat_update(%L, null, null, true, %L)', v_chat, v_project));
  perform isolation_test.record('ask_ai', 'ai_chat_update', 'ask_editor', 'positive control: into a project of their own workspace', res.state is null
    and exists (select 1 from public.ai_chats where id = v_chat and project_id = v_project), res.msg);
  select * into res from isolation_test.try('ask_editor', format('select public.ai_chat_update(%L, ''Deadlines'', true, false, null)', v_chat));
  perform isolation_test.record('ask_ai', 'ai_chat_update', 'ask_editor', 'renames and pins their own', res.state is null
    and exists (select 1 from public.ai_chats where id = v_chat and title = 'Deadlines' and pinned), res.msg);
  select * into res from isolation_test.try('ask_editor', format('select public.ai_chat_delete(%L)', v_chat));
  perform isolation_test.record('ask_ai', 'ai_chat_delete', 'ask_editor', 'deletes their own with its messages and files', res.state is null
    and not exists (select 1 from public.ai_chat_messages where chat_id = v_chat) and not exists (select 1 from public.ai_chat_files where chat_id = v_chat), res.msg);
  foreach f in array array['insert into public.ai_chats (org_id, user_id, title, model, level) values (''' || v_g || ''', ''' || v_editor || ''', ''x'', ''m'', ''low'')', 'update public.ai_chat_settings set models = null', 'delete from public.ai_chats'] loop
    select * into res from isolation_test.try('ask_editor', f);
    perform isolation_test.record('ask_ai', 'direct writes', 'ask_editor', 'no direct writes: ' || left(f, 20), res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
end;
$$;

-- The run is rolled back, so checks that wait for the end of a transaction would never happen: force them now.
-- Task rules: who may switch them on, what a send-back adds, and reminders that are sent once.
do $$
declare
  v_g uuid; v_owner uuid; v_editor uuid; v_viewer uuid; v_t uuid; v_sub uuid; res record; f text; v_n int; v_row public.tickets;
  v_new text := 'select public.board_create_ticket(%L, %L, '''', ''task'', ''high'', %L, null, %L, %L, null)';
  v_move text := 'select public.board_move_ticket(%L, %L, null, %L)';
  v_save text := 'select public.task_rules_save(%L, %L, %L, %L, %L, %L)';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  insert into isolation_test.ids values ('rule_owner', 'ac000000-0000-0000-0000-000000000001'), ('rule_editor', 'ac000000-0000-0000-0000-000000000002'), ('rule_viewer', 'ac000000-0000-0000-0000-000000000003');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', k || '@isolation.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
    from isolation_test.ids where k like 'rule\_%';
  v_owner := isolation_test.id('rule_owner'); v_editor := isolation_test.id('rule_editor'); v_viewer := isolation_test.id('rule_viewer');
  select * into res from isolation_test.try('rule_owner', $q$select public.create_organization('Org Rules','iso-org-rules')$q$);
  if res.state is not null then raise exception 'seed failed (task rules): %', res.msg; end if;
  select id into v_g from public.organizations where slug = 'iso-org-rules';
  insert into public.memberships (org_id, user_id, role) values (v_g, v_editor, 'editor'), (v_g, v_viewer, 'viewer');

  -- who may switch rules on
  foreach f in array array['rule_editor', 'rule_viewer', 'b_owner'] loop
    select * into res from isolation_test.try(f, format(v_save, v_g, true, 0, true, true, 1));
    perform isolation_test.record('task_rules', 'task_rules_save', f, 'cannot change the rules', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('rule_owner', format(v_save, v_g, true, 2, true, true, 1));
  perform isolation_test.record('task_rules', 'task_rules_save', 'rule_owner', 'only the offered repeats are taken', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('rule_owner', 'select public.task_rules_remind(now())');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'rule_owner', 'server-only', res.state = '42501', coalesce(res.msg, 'ALLOWED'));

  -- with the rule off, sending back adds nothing
  select * into res from isolation_test.try('rule_owner', format(v_new, v_g, 'Poster', 'in_progress', v_editor, v_owner));
  select id into v_t from public.tickets where org_id = v_g and title = 'Poster';
  select * into res from isolation_test.try('rule_editor', format(v_move, v_t, 'in_review', null));
  select * into res from isolation_test.try('rule_owner', format(v_move, v_t, 'in_progress', 'Logo is too small'));
  perform isolation_test.record('task_rules', 'sent_back', 'rule_owner', 'rule off: no to-do', res.state is null and v_t is not null
    and not exists (select 1 from public.tickets where org_id = v_g and parent_id = v_t), coalesce(res.msg, ''));

  select * into res from isolation_test.try('rule_owner', format(v_save, v_g, false, 0, true, true, 1));
  perform isolation_test.record('task_rules', 'task_rules_save', 'rule_owner', 'positive control: the owner saves, and it is logged',
    res.state is null and (select sendback_on from public.task_rules where org_id = v_g)
    and exists (select 1 from public.audit_log where org_id = v_g and action = 'task_rules.changed'), coalesce(res.msg, ''));

  -- taking your own work back is not being sent back
  select * into res from isolation_test.try('rule_editor', format(v_move, v_t, 'in_review', null));
  select * into res from isolation_test.try('rule_editor', format(v_move, v_t, 'in_progress', null));
  perform isolation_test.record('task_rules', 'sent_back', 'rule_editor', 'taking work back adds nothing', res.state is null
    and not exists (select 1 from public.tickets where org_id = v_g and parent_id = v_t), coalesce(res.msg, ''));

  select * into res from isolation_test.try('rule_editor', format(v_move, v_t, 'in_review', null));
  select * into res from isolation_test.try('rule_owner', format(v_move, v_t, 'in_progress', E'Make the logo bigger\nand move it up'));
  select * into v_row from public.tickets where org_id = v_g and parent_id = v_t;
  v_sub := v_row.id;
  perform isolation_test.record('task_rules', 'sent_back', 'rule_owner', 'a send-back adds one to-do for the person, checked by the sender',
    res.state is null and v_row.title = 'Fix: Make the logo bigger' and v_row.assignee_id = v_editor and v_row.reviewer_id = v_owner
    and v_row.status = 'not_started' and v_row.due_date = v_today + 1 and v_row.priority = 'high' and v_row.description like '%move it up%'
    and (select count(*) from public.tickets where org_id = v_g and parent_id = v_t) = 1, coalesce(res.msg, v_row.title));
  perform isolation_test.record('task_rules', 'sent_back', 'rule_owner', 'written in the task history and the list of runs',
    exists (select 1 from public.ticket_activity where org_id = v_g and ticket_id = v_t and action = 'rule')
    and (select count(*) from public.task_rule_runs where org_id = v_g and ticket_id = v_t and rule = 'sent_back' and made_ticket_id = v_sub) = 1);

  -- a to-do that is itself sent back gets no to-do of its own, and the send-back still works
  select * into res from isolation_test.try('rule_editor', format(v_move, v_sub, 'in_review', null));
  select * into res from isolation_test.try('rule_owner', format(v_move, v_sub, 'in_progress', 'Still small'));
  perform isolation_test.record('task_rules', 'sent_back', 'rule_owner', 'no to-do under a to-do', res.state is null
    and not exists (select 1 from public.tickets where org_id = v_g and parent_id = v_sub), coalesce(res.msg, ''));

  -- accepting the task finishes the to-dos the rule made
  select * into res from isolation_test.try('rule_editor', format(v_move, v_t, 'in_review', null));
  select * into res from isolation_test.try('rule_owner', format(v_move, v_t, 'done', null));
  perform isolation_test.record('task_rules', 'sent_back', 'rule_owner', 'accepting the task closes its to-do', res.state is null
    and (select status from public.tickets where id = v_sub) = 'done', coalesce(res.msg, ''));

  -- reminders (the clock is passed in)
  select * into res from isolation_test.try('rule_owner', format(v_new, v_g, 'Late one', 'in_progress', v_editor, v_owner));
  select id into v_t from public.tickets where org_id = v_g and title = 'Late one';
  update public.tickets set due_date = date '2027-01-05' where id = v_t;
  v_n := public.task_rules_remind(timestamptz '2027-01-10 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'rule off: nothing is sent', v_n = 0, v_n::text);
  select * into res from isolation_test.try('rule_owner', format(v_save, v_g, true, 0, true, true, 1));
  v_n := public.task_rules_remind(timestamptz '2027-01-10 08:59+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'nothing before 9 in the morning', v_n = 0, v_n::text);
  v_n := public.task_rules_remind(timestamptz '2027-01-10 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'positive control: the person and the checker are told',
    v_n = 1
    and (select count(*) from public.notifications where org_id = v_g and type = 'ticket_overdue' and user_id = v_editor and title like 'Overdue: T-% Late one') = 1
    and (select count(*) from public.notifications where org_id = v_g and type = 'ticket_overdue' and user_id = v_owner) = 1, v_n::text);
  v_n := public.task_rules_remind(timestamptz '2027-01-10 11:00+05:30') + public.task_rules_remind(timestamptz '2027-01-20 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'once means once', v_n = 0, v_n::text);
  update public.tickets set due_date = date '2027-01-08' where id = v_t;
  v_n := public.task_rules_remind(timestamptz '2027-01-10 12:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'a new date that passes is reminded about again', v_n = 1, v_n::text);

  select * into res from isolation_test.try('rule_owner', format(v_save, v_g, true, 3, false, true, 1));
  v_n := public.task_rules_remind(timestamptz '2027-01-12 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'every 3 days: not after 2', v_n = 0, v_n::text);
  v_n := public.task_rules_remind(timestamptz '2027-01-13 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'every 3 days: again after 3', v_n = 1, v_n::text);
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'the checker is left out when not asked for',
    (select count(*) from public.notifications where org_id = v_g and type = 'ticket_overdue' and user_id = v_owner) = 2);

  -- waiting to be checked: it is the checker who is late
  update public.tickets set status = 'in_review' where id = v_t;
  v_n := public.task_rules_remind(timestamptz '2027-01-17 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'work waiting to be checked reminds the checker',
    v_n = 1 and (select r.person_id from public.task_rule_runs r where r.org_id = v_g and r.ticket_id = v_t and r.day = date '2027-01-17') = v_owner, v_n::text);
  update public.tickets set status = 'on_hold' where id = v_t;
  v_n := public.task_rules_remind(timestamptz '2027-01-24 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'on hold is left alone', v_n = 0, v_n::text);
  update public.tickets set status = 'done' where id = v_t;
  v_n := public.task_rules_remind(timestamptz '2027-01-27 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'finished work is left alone', v_n = 0, v_n::text);

  -- several late tasks make one message
  select * into res from isolation_test.try('rule_owner', format(v_new, v_g, 'Late two', 'in_progress', v_editor, null));
  select * into res from isolation_test.try('rule_owner', format(v_new, v_g, 'Late three', 'backlog', v_editor, null));
  update public.tickets set due_date = date '2027-02-01' where org_id = v_g and title in ('Late two', 'Late three');
  delete from public.notifications where org_id = v_g;
  v_n := public.task_rules_remind(timestamptz '2027-02-05 10:00+05:30');
  perform isolation_test.record('task_rules', 'task_rules_remind', 'postgres', 'several late tasks: one message naming them',
    v_n = 2 and (select count(*) from public.notifications where org_id = v_g and user_id = v_editor) = 1
    and (select title = '2 tasks are overdue' and body like '%Late two%' and body like '%Late three%' and link = '/board'
         from public.notifications where org_id = v_g and user_id = v_editor), v_n::text);

  select count(*) into v_n from public.task_rule_runs where org_id = v_g;
  perform isolation_test.record('task_rules', 'task_rule_runs', 'b_owner', 'another workspace sees none of it',
    v_n > 0 and isolation_test.count_as('b_owner', format('select count(*) from public.task_rule_runs where org_id = %L', v_g)) = 0
    and isolation_test.count_as('rule_viewer', format('select count(*) from public.task_rule_runs where org_id = %L', v_g)) = v_n);
end;
$$;

-- Ask AI actions: a card does nothing until its own person presses it, then only with that person's rights.
do $$
declare
  v_g uuid; v_owner uuid; v_editor uuid; v_viewer uuid; res record; f text; v_n int; v_chat uuid; v_q uuid; v_answer uuid; v_t public.tickets;
  v_other uuid; v_foreign uuid; v_ids uuid[];
  v_new text := 'select public.board_create_ticket(%L, %L, '''', ''task'', ''medium'', %L, null, %L, %L, null)';
  v_confirm text := 'select public.ai_chat_action_confirm(%L)';
  v_cards jsonb;
begin
  insert into isolation_test.ids values ('act_owner', 'ae000000-0000-0000-0000-000000000001'), ('act_editor', 'ae000000-0000-0000-0000-000000000002'), ('act_viewer', 'ae000000-0000-0000-0000-000000000003');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', k || '@isolation.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
    from isolation_test.ids where k like 'act\_%';
  v_owner := isolation_test.id('act_owner'); v_editor := isolation_test.id('act_editor'); v_viewer := isolation_test.id('act_viewer');
  select * into res from isolation_test.try('act_owner', $q$select public.create_organization('Org Act','iso-org-act')$q$);
  if res.state is not null then raise exception 'seed failed (Ask AI actions): %', res.msg; end if;
  select id into v_g from public.organizations where slug = 'iso-org-act';
  insert into public.memberships (org_id, user_id, role) values (v_g, v_editor, 'editor'), (v_g, v_viewer, 'viewer');
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'grant', 100, 'fixture');
  select * into res from isolation_test.try('act_owner', format(v_new, v_g, 'Owner work', 'in_progress', v_owner, v_owner));
  select id into v_other from public.tickets where org_id = v_g and title = 'Owner work';
  select id into v_foreign from public.tickets where org_id = isolation_test.id('org_b') limit 1;

  select chat_id, question_id, answer_id into v_chat, v_q, v_answer
    from public.ai_chat_start(v_g, v_editor, null, null, null, 'gpt-6-luna', 'low', 'make tasks', '[]', 5, 100, 10);

  v_cards := jsonb_build_array(
    jsonb_build_object('kind', 'create_task', 'show', '{"title":"Create a task"}'::jsonb, 'params', jsonb_build_object('title', 'From a card', 'description', 'Details', 'type', 'design', 'priority', 'high', 'assignee_id', v_editor, 'reviewer_id', v_owner, 'due_date', '2027-01-05')),
    jsonb_build_object('kind', 'create_task', 'show', '{}'::jsonb, 'params', jsonb_build_object('title', 'For someone else', 'assignee_id', v_owner)),
    jsonb_build_object('kind', 'change_task', 'show', '{}'::jsonb, 'params', jsonb_build_object('ticket_id', v_other, 'changes', jsonb_build_object('due_date', '2027-02-01'))),
    jsonb_build_object('kind', 'change_task', 'show', '{}'::jsonb, 'params', jsonb_build_object('ticket_id', v_foreign, 'changes', jsonb_build_object('priority', 'low'))),
    jsonb_build_object('kind', 'create_task', 'show', '{}'::jsonb, 'params', jsonb_build_object('title', 'To be dismissed')));

  -- only the server adds cards, and no more than five
  select * into res from isolation_test.try('act_editor', format('select public.ai_chat_actions_add(%L, %L::jsonb)', v_answer, v_cards));
  perform isolation_test.record('ask_actions', 'ai_chat_actions_add', 'act_editor', 'server-only', res.state = '42501', coalesce(res.msg, 'ALLOWED'));
  select * into res from isolation_test.try('postgres', format('select public.ai_chat_actions_add(%L, %L::jsonb)', v_answer, v_cards || v_cards));
  perform isolation_test.record('ask_actions', 'ai_chat_actions_add', 'postgres', 'at most five', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
  v_n := public.ai_chat_actions_add(v_answer, v_cards);
  select array_agg(a.id order by a.seq) into v_ids from public.ai_chat_actions a where a.message_id = v_answer;
  perform isolation_test.record('ask_actions', 'ai_chat_actions_add', 'postgres', 'positive control: five cards, nothing done yet',
    v_n = 5 and cardinality(v_ids) = 5 and (select count(*) from public.tickets where org_id = v_g) = 1, v_n::text);

  -- not while the answer is still being written
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[1]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'not before the answer is finished', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  perform public.ai_chat_finish(v_answer, 'done', 'Here are the cards.', null, '[]'::jsonb, 100, 0, 0, 20, 0, 100);
  v_n := public.ai_chat_actions_add(v_answer, v_cards);
  perform isolation_test.record('ask_actions', 'ai_chat_actions_add', 'postgres', 'nothing is added to a finished answer', v_n = 0, v_n::text);

  -- another person, even the owner, and another workspace
  foreach f in array array['act_owner', 'act_viewer', 'b_owner'] loop
    select * into res from isolation_test.try(f, format(v_confirm, v_ids[1]));
    perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', f, 'cannot press someone else''s card', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
    perform isolation_test.record('ask_actions', 'ai_chat_actions', f, 'cannot read someone else''s card',
      isolation_test.count_as(f, format('select count(*) from public.ai_chat_actions where org_id = %L', v_g)) = 0);
  end loop;

  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[1]));
  select * into v_t from public.tickets where org_id = v_g and title = 'From a card';
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'positive control: the task is made as shown, by that person',
    res.state is null and v_t.reporter_id = v_editor and v_t.assignee_id = v_editor and v_t.reviewer_id = v_owner and v_t.status = 'not_started'
    and v_t.due_date = date '2027-01-05' and v_t.priority = 'high' and v_t.type = 'design'
    and (select a.status = 'done' and a.ticket_number = v_t.number from public.ai_chat_actions a where a.id = v_ids[1]), coalesce(res.msg, ''));
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[1]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'pressing twice makes one task', res.state is null
    and (select count(*) from public.tickets where org_id = v_g and title = 'From a card') = 1, coalesce(res.msg, ''));

  -- the person's own rights still apply, and a refused card stays waiting
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[2]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'an editor cannot give work to someone else', res.state = '42501'
    and (select a.status from public.ai_chat_actions a where a.id = v_ids[2]) = 'pending', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[3]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'cannot change a task they are not on', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[4]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'a task of another workspace is not found', res.state = 'P0002' and v_foreign is not null, coalesce(res.msg, 'ACCEPTED'));

  select * into res from isolation_test.try('act_owner', format('select public.ai_chat_action_dismiss(%L)', v_ids[5]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_dismiss', 'act_owner', 'cannot dismiss someone else''s card', (select a.status from public.ai_chat_actions a where a.id = v_ids[5]) = 'pending');
  select * into res from isolation_test.try('act_editor', format('select public.ai_chat_action_dismiss(%L)', v_ids[5]));
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[5]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'a dismissed card does nothing', res.state = '22023'
    and not exists (select 1 from public.tickets where org_id = v_g and title = 'To be dismissed'), coalesce(res.msg, 'ACCEPTED'));

  -- a change is limited to who, when and how urgent; sending to be checked never finishes a task
  update public.ai_chat_actions set status = 'pending', kind = 'change_task', params = jsonb_build_object('ticket_id', v_t.id, 'changes', jsonb_build_object('title', 'Renamed')) where id = v_ids[2];
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[2]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'nothing but who, date and priority can change', res.state = '22023'
    and (select title from public.tickets where id = v_t.id) = 'From a card', coalesce(res.msg, 'ACCEPTED'));
  update public.ai_chat_actions set kind = 'send_for_check', params = jsonb_build_object('ticket_id', v_t.id) where id = v_ids[2];
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[2]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'sends the task to be checked', res.state is null
    and (select status from public.tickets where id = v_t.id) = 'in_review', coalesce(res.msg, ''));
  update public.ai_chat_actions set status = 'pending' where id = v_ids[2];
  update public.tickets set status = 'done' where id = v_t.id;
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[2]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'a finished task is not reopened', res.state = '22023'
    and (select status from public.tickets where id = v_t.id) = 'done', coalesce(res.msg, 'ACCEPTED'));

  -- someone who is now a viewer can no longer press
  update public.memberships set role = 'viewer' where org_id = v_g and user_id = v_editor;
  update public.ai_chat_actions set status = 'pending', kind = 'create_task', params = '{"title":"Too late"}'::jsonb where id = v_ids[5];
  select * into res from isolation_test.try('act_editor', format(v_confirm, v_ids[5]));
  perform isolation_test.record('ask_actions', 'ai_chat_action_confirm', 'act_editor', 'a viewer cannot press', res.state = '42501'
    and not exists (select 1 from public.tickets where org_id = v_g and title = 'Too late'), coalesce(res.msg, 'ACCEPTED'));

  delete from public.ai_chats where id = v_chat;
  perform isolation_test.record('ask_actions', 'ai_chat_actions', 'postgres', 'cards go with their chat', not exists (select 1 from public.ai_chat_actions where org_id = v_g));
end;
$$;

-- Saved Board views: each person's own, never anyone else's, not even the owner's to see.
do $$
declare
  v_g uuid; v_owner uuid; v_viewer uuid; res record; v_id uuid; f text; v_n int; i int;
  v_save text := 'select public.board_view_save(%L, %L, %L::jsonb)';
begin
  insert into isolation_test.ids values ('view_owner', 'af000000-0000-0000-0000-000000000001'), ('view_viewer', 'af000000-0000-0000-0000-000000000002');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', k || '@isolation.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
    from isolation_test.ids where k like 'view\_%';
  v_owner := isolation_test.id('view_owner'); v_viewer := isolation_test.id('view_viewer');
  select * into res from isolation_test.try('view_owner', $q$select public.create_organization('Org View','iso-org-view')$q$);
  if res.state is not null then raise exception 'seed failed (saved views): %', res.msg; end if;
  select id into v_g from public.organizations where slug = 'iso-org-view';
  insert into public.memberships (org_id, user_id, role) values (v_g, v_viewer, 'viewer');

  select * into res from isolation_test.try('view_viewer', format(v_save, v_g, '  My urgent work ', '{"layout":"list"}'));
  select id into v_id from public.board_views where org_id = v_g and user_id = v_viewer;
  perform isolation_test.record('board_views', 'board_view_save', 'view_viewer', 'positive control: a viewer saves their own, name trimmed',
    res.state is null and (select name from public.board_views where id = v_id) = 'My urgent work', coalesce(res.msg, ''));
  select * into res from isolation_test.try('view_viewer', format(v_save, v_g, 'my URGENT work', '{"layout":"board"}'));
  perform isolation_test.record('board_views', 'board_view_save', 'view_viewer', 'the same name writes over it', res.state is null
    and (select count(*) from public.board_views where org_id = v_g and user_id = v_viewer) = 1
    and (select settings ->> 'layout' from public.board_views where id = v_id) = 'board', coalesce(res.msg, ''));

  perform isolation_test.record('board_views', 'board_views', 'view_viewer', 'positive control: reads their own',
    isolation_test.count_as('view_viewer', format('select count(*) from public.board_views where org_id = %L', v_g)) = 1);
  foreach f in array array['view_owner', 'b_owner'] loop
    perform isolation_test.record('board_views', 'board_views', f, 'cannot read someone else''s view',
      isolation_test.count_as(f, format('select count(*) from public.board_views where org_id = %L', v_g)) = 0);
    select * into res from isolation_test.try(f, format('select public.board_view_delete(%L)', v_id));
    perform isolation_test.record('board_views', 'board_view_delete', f, 'cannot delete someone else''s view', exists (select 1 from public.board_views where id = v_id));
  end loop;
  select * into res from isolation_test.try('b_owner', format(v_save, v_g, 'Intruder', '{}'));
  perform isolation_test.record('board_views', 'board_view_save', 'b_owner', 'cannot save into another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('view_viewer', format(v_save, v_g, '   ', '{}'));
  perform isolation_test.record('board_views', 'board_view_save', 'view_viewer', 'a name is needed', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('view_viewer', format(v_save, v_g, 'Not an object', '[1]'));
  perform isolation_test.record('board_views', 'board_view_save', 'view_viewer', 'settings must be an object', res.state is not null, coalesce(res.msg, 'ACCEPTED'));

  for i in 2..30 loop
    select * into res from isolation_test.try('view_viewer', format(v_save, v_g, 'View ' || i, '{}'));
  end loop;
  select * into res from isolation_test.try('view_viewer', format(v_save, v_g, 'One too many', '{}'));
  select count(*) into v_n from public.board_views where org_id = v_g and user_id = v_viewer;
  perform isolation_test.record('board_views', 'board_view_save', 'view_viewer', 'thirty at most', res.state = '22023' and v_n = 30, v_n::text);
  select * into res from isolation_test.try('view_viewer', format(v_save, v_g, 'View 2', '{"layout":"list"}'));
  perform isolation_test.record('board_views', 'board_view_save', 'view_viewer', 'a full list can still be changed', res.state is null, coalesce(res.msg, ''));

  select * into res from isolation_test.try('view_viewer', format('select public.board_view_delete(%L)', v_id));
  perform isolation_test.record('board_views', 'board_view_delete', 'view_viewer', 'positive control: deletes their own', not exists (select 1 from public.board_views where id = v_id), coalesce(res.msg, ''));

  -- Board access taken away: nothing left to read, save or delete
  insert into public.feature_access (org_id, user_id, feature, level) values (v_g, v_viewer, 'board', 'none');
  select id into v_id from public.board_views where org_id = v_g and user_id = v_viewer limit 1;
  select * into res from isolation_test.try('view_viewer', format(v_save, v_g, 'After', '{}'));
  perform isolation_test.record('board_views', 'board_view_save', 'view_viewer', 'no board access, no saving', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('view_viewer', format('select public.board_view_delete(%L)', v_id));
  perform isolation_test.record('board_views', 'board_view_delete', 'view_viewer', 'no board access, no deleting', exists (select 1 from public.board_views where id = v_id));
  perform isolation_test.record('board_views', 'board_views', 'view_viewer', 'no board access, nothing read',
    isolation_test.count_as('view_viewer', format('select count(*) from public.board_views where org_id = %L', v_g)) = 0);
end;
$$;

-- Client View: a client is not a member. They reach their shared projects through the client_* functions, nothing else.
do $$
declare
  v_g uuid; v_owner uuid; v_editor uuid; v_sale uuid; v_secret uuid; res record; f text; r record; v_n int; i int;
  v_t uuid; v_hidden uuid; v_sub uuid; v_other uuid; v_loose uuid; v_ann uuid; v_path1 text; v_path2 text; v_v1 uuid; v_v2 uuid; v_file uuid;
  v_home jsonb; v_task jsonb; v_comment uuid; v_brief uuid;
  v_hash text := 'select encode(sha256(convert_to(%L, ''UTF8'')), ''hex'')';
  v_invite text := 'select public.client_invite(%L, %L, %L, %L, array[%L]::uuid[])';
  v_new text := 'select public.board_create_ticket(%L, %L, ''team notes'', ''design'', ''medium'', ''in_progress'', null, %L, %L, null, p_project => %L)';
  v_add text := 'select public.board_add_version(%L, ''team note'', array[%L]::text[], array[''work.png'']::text[], true)';
  v_move text := 'select public.board_move_ticket(%L, %L, null, null)';
begin
  insert into isolation_test.ids values ('cl_owner', 'b1000000-0000-0000-0000-000000000001'), ('cl_editor', 'b1000000-0000-0000-0000-000000000002'),
    ('cl_ann', 'b1000000-0000-0000-0000-000000000003'), ('cl_ben', 'b1000000-0000-0000-0000-000000000004'), ('cl_eve', 'b1000000-0000-0000-0000-000000000005');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', k || '@isolation.test', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
    from isolation_test.ids where k like 'cl\_%';
  v_owner := isolation_test.id('cl_owner'); v_editor := isolation_test.id('cl_editor');
  select * into res from isolation_test.try('cl_owner', $q$select public.create_organization('Org Client','iso-org-client')$q$);
  if res.state is not null then raise exception 'seed failed (client view): %', res.msg; end if;
  select id into v_g from public.organizations where slug = 'iso-org-client';
  insert into public.memberships (org_id, user_id, role) values (v_g, v_editor, 'editor');
  insert into public.projects (org_id, name) values (v_g, 'Sale') returning id into v_sale;
  insert into public.projects (org_id, name, brief) values (v_g, 'Secret', 'internal brief') returning id into v_secret;
  select * into res from isolation_test.try('cl_owner', format(v_new, v_g, 'Shared banner', v_editor, v_owner, v_sale));
  select * into res from isolation_test.try('cl_owner', format(v_new, v_g, 'Hidden money matter', v_editor, v_owner, v_sale));
  select * into res from isolation_test.try('cl_owner', format(v_new, v_g, 'A private step', v_editor, v_owner, v_sale));
  select * into res from isolation_test.try('cl_owner', format(v_new, v_g, 'Other project work', v_editor, v_owner, v_secret));
  select * into res from isolation_test.try('cl_owner', format(v_new, v_g, 'No project work', v_editor, v_owner, null));
  select id into v_t from public.tickets where org_id = v_g and title = 'Shared banner';
  select id into v_hidden from public.tickets where org_id = v_g and title = 'Hidden money matter';
  select id into v_sub from public.tickets where org_id = v_g and title = 'A private step';
  select id into v_other from public.tickets where org_id = v_g and title = 'Other project work';
  select id into v_loose from public.tickets where org_id = v_g and title = 'No project work';
  if v_t is null or v_loose is null then raise exception 'seed failed (client view tickets): %', res.msg; end if;
  update public.tickets set parent_id = v_t where id = v_sub;
  select * into res from isolation_test.try('cl_editor', format('select public.ticket_client_hide(%L, true)', v_hidden));
  perform isolation_test.record('client_view', 'ticket_client_hide', 'cl_editor', 'needs full board access', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format('select public.ticket_client_hide(%L, true)', v_hidden));

  -- ---- inviting --------------------------------------------------------------------------------------------------
  execute format(v_hash, 'ann-link') into f;
  select * into res from isolation_test.try('cl_editor', format(v_invite, v_g, 'cl_ann@isolation.test', 'Ann', f, v_sale));
  perform isolation_test.record('client_view', 'client_invite', 'cl_editor', 'only an owner or admin', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('b_owner', format(v_invite, v_g, 'x@isolation.test', 'X', f, v_sale));
  perform isolation_test.record('client_view', 'client_invite', 'b_owner', 'not into another workspace', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format(v_invite, v_g, 'cl_editor@isolation.test', 'Teammate', f, v_sale));
  perform isolation_test.record('client_view', 'client_invite', 'cl_owner', 'a teammate is not a client', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format(v_invite, v_g, 'cl_ann@isolation.test', 'Ann', f, (select id from public.projects where org_id = isolation_test.id('org_a') limit 1)));
  perform isolation_test.record('client_view', 'client_invite', 'cl_owner', 'only this workspace''s projects', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format(v_invite, v_g, ' CL_Ann@isolation.test ', 'Ann', f, v_sale));
  select id into v_ann from public.client_people where org_id = v_g and email = 'cl_ann@isolation.test';
  perform isolation_test.record('client_view', 'client_invite', 'cl_owner', 'positive control: invited, one project', res.state is null and v_ann is not null
    and (select count(*) from public.client_projects where client_id = v_ann) = 1, coalesce(res.msg, ''));
  execute format(v_hash, 'ben-link') into f;
  select * into res from isolation_test.try('cl_owner', format(v_invite, v_g, 'cl_ben@isolation.test', 'Ben', f, v_secret));
  perform isolation_test.record('client_view', 'client_people', 'cl_owner', 'the link''s hash is not readable', isolation_test.count_as('cl_owner', 'select count(token_hash)::int from public.client_people') = -1);

  select * into res from isolation_test.try('cl_eve', 'select public.client_accept(''ann-link'')');
  perform isolation_test.record('client_view', 'client_accept', 'cl_eve', 'only the invited address', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ann', 'select public.client_accept(''wrong-link'')');
  perform isolation_test.record('client_view', 'client_accept', 'cl_ann', 'a wrong link does nothing', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ann', 'select public.client_accept(''ann-link'')');
  perform isolation_test.record('client_view', 'client_accept', 'cl_ann', 'positive control: accepted', res.state is null
    and (select user_id = isolation_test.id('cl_ann') and token_hash is null from public.client_people where id = v_ann), coalesce(res.msg, ''));
  select * into res from isolation_test.try('cl_ann', 'select public.client_accept(''ann-link'')');
  perform isolation_test.record('client_view', 'client_accept', 'cl_ann', 'a link works once', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ben', 'select public.client_accept(''ben-link'')');

  -- ---- a client reads nothing from any table ----------------------------------------------------------------------
  for r in
    select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  loop
    v_n := isolation_test.count_as('cl_ann', format('select count(*)::int from public.%I where org_id = %L', r.relname, v_g));
    perform isolation_test.record('client_view', r.relname, 'cl_ann', 'a client reads none of the table', v_n in (0, -1), v_n::text);
  end loop;
  perform isolation_test.record('client_view', 'organizations', 'cl_ann', 'a client reads no workspace row', isolation_test.count_as('cl_ann', 'select count(*)::int from public.organizations') in (0, -1));
  perform isolation_test.record('client_view', 'profiles', 'cl_ann', 'a client reads no one else''s profile',
    isolation_test.count_as('cl_ann', format('select count(*)::int from public.profiles where id <> %L', isolation_test.id('cl_ann'))) in (0, -1));

  -- ---- what is shown ----------------------------------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', isolation_test.id('cl_ann')::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', isolation_test.id('cl_ann'), 'role', 'authenticated')::text, true);
  v_home := public.client_home();
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform isolation_test.record('client_view', 'client_home', 'cl_ann', 'only the shared project and its shown task',
    jsonb_array_length(v_home) = 1 and jsonb_array_length(v_home -> 0 -> 'projects') = 1
    and v_home -> 0 -> 'projects' -> 0 ->> 'name' = 'Sale' and jsonb_array_length(v_home -> 0 -> 'projects' -> 0 -> 'tasks') = 1
    and v_home -> 0 -> 'projects' -> 0 -> 'tasks' -> 0 ->> 'title' = 'Shared banner'
    and v_home::text not like '%Hidden money%' and v_home::text not like '%private step%' and v_home::text not like '%Other project%' and v_home::text not like '%No project%'
    and v_home::text not like '%team notes%' and v_home::text not like '%internal brief%', v_home::text);
  foreach f in array array[v_hidden::text, v_sub::text, v_other::text, v_loose::text, (select id::text from public.tickets where org_id = isolation_test.id('org_a') limit 1)] loop
    select * into res from isolation_test.try('cl_ann', format('select public.client_task(%L)', f));
    perform isolation_test.record('client_view', 'client_task', 'cl_ann', 'anything not shown is not found', res.state = 'P0002', coalesce(res.msg, 'SHOWN ' || f));
    select * into res from isolation_test.try('cl_ann', format('select public.client_comment(%L, ''hello'')', f));
    perform isolation_test.record('client_view', 'client_comment', 'cl_ann', 'cannot write on what is not shown', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED ' || f));
  end loop;
  foreach f in array array['cl_editor', 'cl_owner', 'cl_eve', 'cl_ben'] loop
    select * into res from isolation_test.try(f, format('select public.client_task(%L)', v_t));
    perform isolation_test.record('client_view', 'client_task', f, 'not their task to open this way', res.state = 'P0002', coalesce(res.msg, 'SHOWN'));
  end loop;

  -- ---- comments ---------------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('cl_editor', format('select public.board_add_comment(%L, ''internal grumble'')', v_t));
  select id into v_comment from public.ticket_comments where ticket_id = v_t and body = 'internal grumble';
  perform set_config('request.jwt.claim.sub', isolation_test.id('cl_ann')::text, true);
  v_task := public.client_task(v_t);
  perform set_config('request.jwt.claim.sub', '', true);
  perform isolation_test.record('client_view', 'client_task', 'cl_ann', 'team comments stay private',
    jsonb_array_length(v_task -> 'comments') = 0 and v_task::text not like '%grumble%' and v_task::text not like '%team notes%' and v_task ->> 'brief' is null, v_task::text);
  select * into res from isolation_test.try('b_owner', format('select public.ticket_comment_share(%L, true)', v_comment));
  perform isolation_test.record('client_view', 'ticket_comment_share', 'b_owner', 'another workspace cannot show it', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ann', format('select public.ticket_comment_share(%L, true)', v_comment));
  perform isolation_test.record('client_view', 'ticket_comment_share', 'cl_ann', 'a client cannot show themselves one', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_editor', format('select public.ticket_comment_share(%L, true)', v_comment));
  perform set_config('request.jwt.claim.sub', isolation_test.id('cl_ann')::text, true);
  v_task := public.client_task(v_t);
  perform set_config('request.jwt.claim.sub', '', true);
  perform isolation_test.record('client_view', 'ticket_comment_share', 'cl_editor', 'its writer can show it', res.state is null and v_task -> 'comments' -> 0 ->> 'body' = 'internal grumble', coalesce(res.msg, ''));
  delete from public.notifications where org_id = v_g;
  select * into res from isolation_test.try('cl_ann', format('select public.client_comment(%L, ''Looks good so far'')', v_t));
  perform isolation_test.record('client_view', 'client_comment', 'cl_ann', 'positive control: the team sees it and is told', res.state is null
    and exists (select 1 from public.ticket_comments where ticket_id = v_t and client_id = v_ann and client_visible)
    and exists (select 1 from public.notifications where org_id = v_g and user_id = v_editor), coalesce(res.msg, ''));

  -- ---- versions, sending, deciding --------------------------------------------------------------------------------
  v_path1 := 'org/' || v_g || '/brand/none/ticket-file/one.png';
  v_path2 := 'org/' || v_g || '/brand/none/ticket-file/two.png';
  insert into public.media_assets (org_id, path, kind, content_type, size_bytes) values (v_g, v_path1, 'ticket-file', 'image/png', 100), (v_g, v_path2, 'ticket-file', 'image/png', 100);
  select * into res from isolation_test.try('cl_editor', format(v_add, v_t, v_path1));
  select id into v_v1 from public.ticket_versions where ticket_id = v_t and number = 1;
  select id into v_file from public.ticket_attachments where version_id = v_v1;
  select * into res from isolation_test.try('cl_ann', format('select public.client_file(%L)', v_file));
  perform isolation_test.record('client_view', 'client_file', 'cl_ann', 'a version not sent has no files for them', res.state = 'P0002', coalesce(res.msg, 'GIVEN'));
  select * into res from isolation_test.try('cl_owner', format('select public.ticket_client_send(%L)', v_t));
  perform isolation_test.record('client_view', 'ticket_client_send', 'cl_owner', 'the team checks it first', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format(v_move, v_t, 'done'));
  select * into res from isolation_test.try('cl_editor', format('select public.ticket_client_send(%L)', v_t));
  perform isolation_test.record('client_view', 'ticket_client_send', 'cl_editor', 'only the checker or full access sends', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format('select public.ticket_client_send(%L)', v_loose));
  perform isolation_test.record('client_view', 'ticket_client_send', 'cl_owner', 'only a task a client is shown', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format('select public.ticket_client_send(%L)', v_t));
  perform set_config('request.jwt.claim.sub', isolation_test.id('cl_ann')::text, true);
  v_task := public.client_task(v_t);
  perform set_config('request.jwt.claim.sub', '', true);
  perform isolation_test.record('client_view', 'ticket_client_send', 'cl_owner', 'positive control: waiting for the client, without the team''s note',
    res.state is null and v_task ->> 'stage' = 'review' and v_task ->> 'awaitingVersionId' = v_v1::text and jsonb_array_length(v_task -> 'versions') = 1
    and jsonb_array_length(v_task -> 'versions' -> 0 -> 'files') = 1 and v_task::text not like '%team note%', coalesce(res.msg, v_task::text));
  select * into res from isolation_test.try('cl_ann', format('select public.client_file(%L)', v_file));
  perform isolation_test.record('client_view', 'client_file', 'cl_ann', 'positive control: the sent file', res.state is null, coalesce(res.msg, ''));
  select * into res from isolation_test.try('cl_ben', format('select public.client_file(%L)', v_file));
  perform isolation_test.record('client_view', 'client_file', 'cl_ben', 'another client gets nothing', res.state = 'P0002', coalesce(res.msg, 'GIVEN'));
  select * into res from isolation_test.try('cl_ben', format('select public.client_decide(%L, %L, true, null)', v_t, v_v1));
  perform isolation_test.record('client_view', 'client_decide', 'cl_ben', 'another client cannot decide', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format('select public.client_decide(%L, %L, true, null)', v_t, v_v1));
  perform isolation_test.record('client_view', 'client_decide', 'cl_owner', 'the team cannot approve for the client', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format('select public.board_deliver_ticket(%L, true)', v_t));
  perform isolation_test.record('client_view', 'board_deliver_ticket', 'cl_owner', 'not while the client has not answered', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ann', format('select public.client_decide(%L, %L, true, null)', v_t, gen_random_uuid()));
  perform isolation_test.record('client_view', 'client_decide', 'cl_ann', 'only the version on screen', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ann', format('select public.client_decide(%L, %L, false, ''  '')', v_t, v_v1));
  perform isolation_test.record('client_view', 'client_decide', 'cl_ann', 'changes need words', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ann', format('select public.client_decide(%L, %L, false, ''Bigger logo'')', v_t, v_v1));
  perform isolation_test.record('client_view', 'client_decide', 'cl_ann', 'asking for changes reopens the task', res.state is null
    and (select status = 'in_progress' and client_state = 'changes' and rejection_note = 'Bigger logo' from public.tickets where id = v_t)
    and (select client_decision = 'changes' from public.ticket_versions where id = v_v1), coalesce(res.msg, ''));
  select * into res from isolation_test.try('cl_ann', format('select public.client_decide(%L, %L, true, null)', v_t, v_v1));
  perform isolation_test.record('client_view', 'client_decide', 'cl_ann', 'an answered request is closed', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format(v_move, v_t, 'done'));
  select * into res from isolation_test.try('cl_owner', format('select public.ticket_client_send(%L)', v_t));
  perform isolation_test.record('client_view', 'ticket_client_send', 'cl_owner', 'the refused version is not sent again', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_owner', format(v_move, v_t, 'in_progress'));
  select * into res from isolation_test.try('cl_editor', format(v_add, v_t, v_path2));
  select id into v_v2 from public.ticket_versions where ticket_id = v_t and number = 2;
  select * into res from isolation_test.try('cl_owner', format(v_move, v_t, 'done'));
  select * into res from isolation_test.try('cl_owner', format('select public.ticket_client_send(%L)', v_t));
  select * into res from isolation_test.try('cl_ann', format('select public.client_decide(%L, %L, true, ''Love it'')', v_t, v_v2));
  perform isolation_test.record('client_view', 'client_decide', 'cl_ann', 'positive control: V2 approved', res.state is null
    and (select client_state = 'approved' and status = 'done' from public.tickets where id = v_t), coalesce(res.msg, ''));
  select * into res from isolation_test.try('cl_owner', format('select public.board_deliver_ticket(%L, true)', v_t));
  perform set_config('request.jwt.claim.sub', isolation_test.id('cl_ann')::text, true);
  v_task := public.client_task(v_t);
  perform set_config('request.jwt.claim.sub', '', true);
  perform isolation_test.record('client_view', 'board_deliver_ticket', 'cl_owner', 'approved work is delivered', res.state is null and v_task ->> 'stage' = 'delivered', coalesce(res.msg, v_task ->> 'stage'));
  select * into res from isolation_test.try('cl_owner', format('select public.board_deliver_ticket(%L, false)', v_t));
  select * into res from isolation_test.try('cl_owner', format(v_move, v_t, 'in_progress'));
  perform isolation_test.record('client_view', 'tickets', 'cl_owner', 'reopening withdraws the approval',
    (select client_state is null and client_version_id is null from public.tickets where id = v_t), coalesce(res.msg, ''));

  -- ---- moved to another client's project: nothing the first one saw goes along --------------------------------------
  select * into res from isolation_test.try('cl_owner', format('select public.board_update_ticket(%L, %L::jsonb)', v_t, jsonb_build_object('project_id', v_secret)));
  perform set_config('request.jwt.claim.sub', isolation_test.id('cl_ben')::text, true);
  v_task := public.client_task(v_t);
  perform set_config('request.jwt.claim.sub', '', true);
  perform isolation_test.record('client_view', 'client_task', 'cl_ben', 'a moved task brings no versions or comments', res.state is null
    and jsonb_array_length(v_task -> 'versions') = 0 and jsonb_array_length(v_task -> 'comments') = 0 and v_task ->> 'stage' = 'production', coalesce(res.msg, v_task::text));
  select * into res from isolation_test.try('cl_ben', format('select public.client_file(%L)', v_file));
  perform isolation_test.record('client_view', 'client_file', 'cl_ben', 'nor the other client''s files', res.state = 'P0002', coalesce(res.msg, 'GIVEN'));
  select * into res from isolation_test.try('cl_ann', format('select public.client_task(%L)', v_t));
  perform isolation_test.record('client_view', 'client_task', 'cl_ann', 'and leaves the first client''s view', res.state = 'P0002', coalesce(res.msg, 'SHOWN'));
  -- moved back, as the checks below expect; what was withdrawn stays withdrawn
  update public.tickets set project_id = v_sale where id = v_t;
  update public.ticket_versions set sent_to_client_at = now() where ticket_id = v_t and number = 2;

  -- ---- a new request -----------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('cl_ann', format('select public.client_brief(%L, ''A new flyer'', ''Blue please'', null)', v_secret));
  perform isolation_test.record('client_view', 'client_brief', 'cl_ann', 'not into a project they are not shown', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_eve', format('select public.client_brief(%L, ''A new flyer'', '''', null)', v_sale));
  perform isolation_test.record('client_view', 'client_brief', 'cl_eve', 'only a client can send one', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('cl_ann', format('select public.client_brief(%L, ''A new flyer'', ''Blue please'', null)', v_sale));
  select id into v_brief from public.tickets where org_id = v_g and title = 'A new flyer';
  perform isolation_test.record('client_view', 'client_brief', 'cl_ann', 'positive control: lands in the backlog, reported by the owner', res.state is null
    and (select status = 'backlog' and source = 'app' and reporter_id = v_owner and client_brief_by = v_ann and assignee_id is null from public.tickets where id = v_brief), coalesce(res.msg, ''));
  update public.tickets set description = 'team scribbles' where id = v_brief;
  perform set_config('request.jwt.claim.sub', isolation_test.id('cl_ann')::text, true);
  v_task := public.client_task(v_brief);
  perform set_config('request.jwt.claim.sub', '', true);
  perform isolation_test.record('client_view', 'client_task', 'cl_ann', 'their own words, not the team''s later ones', v_task ->> 'brief' = 'Blue please' and v_task::text not like '%scribbles%', v_task::text);
  for i in 2..10 loop
    select * into res from isolation_test.try('cl_ann', format('select public.client_brief(%L, %L, '''', null)', v_sale, 'Request ' || i));
  end loop;
  select * into res from isolation_test.try('cl_ann', format('select public.client_brief(%L, ''One too many'', '''', null)', v_sale));
  perform isolation_test.record('client_view', 'client_brief', 'cl_ann', 'ten a day at most', res.state = '22023'
    and (select count(*) from public.tickets where org_id = v_g and client_brief_by = v_ann) = 10, coalesce(res.msg, 'ACCEPTED'));

  -- ---- a client has no team powers ----------------------------------------------------------------------------------
  foreach f in array array[
    format(v_new, v_g, 'Client made', null, null, v_sale), format('select public.board_add_comment(%L, ''as team'')', v_t),
    format(v_move, v_t, 'done'), format('select public.ticket_client_send(%L)', v_t), format('select public.ticket_client_hide(%L, false)', v_hidden),
    format('select public.client_set_projects(%L, array[%L]::uuid[])', v_ann, v_secret), format('select public.client_remove(%L)', v_ann),
    format(v_invite, v_g, 'friend@isolation.test', 'Friend', repeat('a', 64), v_sale), format('select public.board_view_save(%L, ''x'', ''{}'')', v_g)
  ] loop
    select * into res from isolation_test.try('cl_ann', f);
    perform isolation_test.record('client_view', 'team functions', 'cl_ann', 'refused to a client', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || f));
  end loop;
  perform isolation_test.record('client_view', 'board_people', 'cl_ann', 'the team''s names are not listed', isolation_test.count_as('cl_ann', format('select count(*)::int from public.board_people(%L)', v_g)) in (0, -1));

  -- ---- taking it away -----------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('cl_owner', format('select public.client_remove(%L)', v_ann));
  perform isolation_test.record('client_view', 'client_remove', 'cl_owner', 'removed client is shown nothing', res.state is null
    and isolation_test.count_as('cl_ann', 'select jsonb_array_length(public.client_home())') = 0, coalesce(res.msg, ''));
  foreach f in array array[format('select public.client_task(%L)', v_t), format('select public.client_file(%L)', v_file)] loop
    select * into res from isolation_test.try('cl_ann', f);
    perform isolation_test.record('client_view', 'client_remove', 'cl_ann', 'and can open nothing', res.state = 'P0002', coalesce(res.msg, 'SHOWN'));
  end loop;
  perform isolation_test.record('client_view', 'is_client', 'cl_ben', 'positive control: another client still is one', isolation_test.count_as('cl_ben', 'select public.is_client()::int') = 1);
  update public.organizations set status = 'suspended' where id = v_g;
  perform isolation_test.record('client_view', 'client_home', 'cl_ben', 'a suspended workspace shows its clients nothing',
    isolation_test.count_as('cl_ben', 'select jsonb_array_length(public.client_home())') = 0 and isolation_test.count_as('cl_ben', 'select public.is_client()::int') = 0);
end;
$$;

-- Plan posts: a planned post keeps its id, what is made is linked to it, and nothing crosses a workspace ------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_brand2 uuid; v_owner uuid; v_admin uuid; v_editor uuid; v_s uuid; v_s2 uuid; v_other uuid; v_k text; res record;
  v_p0 uuid; v_p1 uuid; v_p2 uuid; v_p3 uuid; v_job uuid; v_row uuid; v_car uuid; v_vid uuid; v_item uuid; v_n int; v_t text; v_before timestamptz;
  v_cal jsonb := '[
    {"scheduled_date":"2027-03-02","platform":"instagram","content_type":"carousel","title":"Second day"},
    {"scheduled_date":"2027-03-01","platform":"instagram","content_type":"post","title":"First day","hook":"A hook","pillar":"Trust","stage":"consider"},
    {"scheduled_date":null,"platform":"linkedin","content_type":"post","title":"Any day","stage":"someday"},
    {"scheduled_date":"2027-03-03","platform":"instagram","content_type":"video","title":"Third day"}]';
  v_brief text := 'select * from public.start_studio_job(''studio.brief'', %L, %L, %L, %L::jsonb)';
  v_base jsonb := '{"topic":"T","platform":"instagram","aspect_ratio":"4:5","style_id":"editorial-photo","model":"gpt-image-1-mini","source_kind":"strategy"}';
begin
  insert into isolation_test.ids values
    ('pp_owner', '70000000-0000-0000-0000-000000000001'), ('pp_admin', '70000000-0000-0000-0000-000000000002'),
    ('pp_editor', '70000000-0000-0000-0000-000000000003');
  foreach v_k in array array['pp_owner','pp_admin','pp_editor'] loop
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (isolation_test.id(v_k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_k || '@isolation.test', '', now(), '{}', '{}', now(), now());
  end loop;
  v_owner := isolation_test.id('pp_owner'); v_admin := isolation_test.id('pp_admin'); v_editor := isolation_test.id('pp_editor');
  select * into res from isolation_test.try('pp_owner', $q$select public.create_organization('Org Plan','iso-org-plan')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-plan';
  select id into v_brand from public.brands where org_id = v_g limit 1;
  insert into public.brands (org_id, name) values (v_g, 'Second brand') returning id into v_brand2;

  -- ---- a calendar becomes posts ---------------------------------------------------------------------------------------
  insert into public.strategies (org_id, brand_id, status, scope, created_by) values (v_g, v_brand, 'completed', 'week', v_owner) returning id into v_s;
  update public.strategies set content_calendar = v_cal where id = v_s;
  select string_agg(title, '|' order by position) into v_t from public.plan_posts where strategy_id = v_s and org_id = v_g and brand_id = v_brand;
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'each planned post is a row, by day, undated last', v_t = 'First day|Second day|Third day|Any day', coalesce(v_t, '-'));
  select count(*) into v_n from public.strategies s cross join lateral jsonb_array_elements(s.content_calendar) with ordinality x(i, o)
    join public.plan_posts p on p.id = (x.i->>'id')::uuid and p.position = x.o - 1 and p.title = x.i->>'title' and p.scheduled_date is not distinct from (x.i->>'scheduled_date')::date
    where s.id = v_s;
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'the calendar carries the same posts, in the same order, with their ids', v_n = 4, 'matching=' || v_n);
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'hook and pillar are kept', exists (select 1 from public.plan_posts where strategy_id = v_s and hook = 'A hook' and pillar = 'Trust'));
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'the stage is kept, and an unknown one left out',
    (select string_agg(coalesce(stage, '-'), '|' order by position) from public.plan_posts where strategy_id = v_s) = 'consider|-|-|-'
    and (select content_calendar->0->>'stage' from public.strategies where id = v_s) = 'consider' and not (select content_calendar->3 ? 'stage' from public.strategies where id = v_s));
  select id into v_p0 from public.plan_posts where strategy_id = v_s and position = 0;
  select id into v_p1 from public.plan_posts where strategy_id = v_s and position = 1;
  select id into v_p2 from public.plan_posts where strategy_id = v_s and position = 2;
  select id into v_p3 from public.plan_posts where strategy_id = v_s and position = 3;
  insert into public.strategies (org_id, brand_id, status, scope, content_calendar) values (v_g, v_brand, 'completed', 'day', '[{"title":"","platform":"x","scheduled_date":"2027-02-31"},"junk"]') returning id into v_s2;
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'a missing title or impossible date does not lose the plan',
    (select count(*) from public.plan_posts where strategy_id = v_s2 and title = 'Untitled post' and scheduled_date is null) = 1 and (select count(*) from public.plan_posts where strategy_id = v_s2) = 1);

  -- ---- what is made is linked -------------------------------------------------------------------------------------------
  select job_id, row_id into v_job, v_row from public.start_studio_job('studio.brief', v_g, v_brand, v_owner, v_base || jsonb_build_object('strategy_id', v_s, 'calendar_index', 3, 'plan_post_id', v_p0));
  perform isolation_test.record('plan', 'start_studio_job', 'postgres', 'the id decides, not the place in the list', (select plan_post_id from public.studio_jobs where id = v_row) = v_p0);
  update public.studio_jobs set status = 'done', outputs = jsonb_build_array(jsonb_build_object('path', 'org/' || v_g || '/a.jpg', 'thumb_path', 'org/' || v_g || '/at.jpg', 'width', 10, 'height', 10)) where id = v_row;
  select * into res from isolation_test.try('pp_owner', format('select public.save_studio_to_content(%L, 0)', v_row));
  select id into v_item from public.content_items where studio_job_id = v_row and plan_post_id = v_p0;
  perform isolation_test.record('plan', 'save_studio_to_content', 'pp_owner', 'the finished post belongs to the planned one', res.state is null and v_item is not null, coalesce(res.msg, 'not linked'));
  select row_id into v_car from public.start_carousel_job('carousel.outline', v_g, v_brand, v_owner, jsonb_build_object('topic', 'T', 'platform', 'instagram', 'slide_count', 3, 'source_kind', 'strategy', 'strategy_id', v_s, 'calendar_index', 1));
  perform isolation_test.record('plan', 'start_carousel_job', 'postgres', 'a caller that sends only the place in the list is linked too', (select plan_post_id from public.carousel_jobs where id = v_car) = v_p1);
  select row_id into v_vid from public.start_video_job('video.storyboard', v_g, v_brand, v_owner, jsonb_build_object('topic', 'T', 'platform', 'instagram', 'video_type', 'problem-fix', 'engine', 'gemini-omni-1.2-flash', 'resolution', '720p', 'plan_post_id', v_p2));
  perform isolation_test.record('plan', 'start_video_job', 'postgres', 'a video is linked', (select plan_post_id from public.video_jobs where id = v_vid) = v_p2);
  update public.carousel_jobs set status = 'draft_ready', outline = '[{"type":"cover"},{"type":"step"},{"type":"cta"}]' where id = v_car;
  select row_id into v_vid from public.start_video_job('video.motion', v_g, v_brand, v_owner, jsonb_build_object('carousel_job_id', v_car));
  perform isolation_test.record('plan', 'start_video_job', 'postgres', 'a video made from a planned carousel is for the same post', (select plan_post_id from public.video_jobs where id = v_vid) = v_p1);
  select row_id into v_row from public.start_studio_job('studio.brief', v_g, v_brand, v_owner, (v_base - 'source_kind') || '{"topic":"Own idea"}');
  perform isolation_test.record('plan', 'start_studio_job', 'postgres', 'a post of one''s own belongs to no plan', (select plan_post_id is null from public.studio_jobs where id = v_row));

  -- ---- nothing crosses a workspace, a brand or an unfinished plan ---------------------------------------------------------
  select count(*) into v_n from public.jobs where org_id = v_g;
  insert into public.organizations (name, slug, plan_id, created_by) select 'Org Plan 2', 'iso-org-plan2', plan_id, v_owner from public.organizations where id = v_g returning id into v_other;
  insert into public.brands (org_id, name) values (v_other, 'Theirs') returning id into v_k;
  select * into res from isolation_test.try('postgres', format(v_brief, v_other, v_k, v_owner, (v_base - 'source_kind') || jsonb_build_object('plan_post_id', v_p0)));
  perform isolation_test.record('plan', 'start_studio_job', 'postgres', 'another workspace''s planned post is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format(v_brief, v_g, v_brand2, v_owner, (v_base - 'source_kind') || jsonb_build_object('plan_post_id', v_p0)));
  perform isolation_test.record('plan', 'start_studio_job', 'postgres', 'another brand''s planned post is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.strategies set status = 'failed' where id = v_s2;
  select * into res from isolation_test.try('postgres', format(v_brief, v_g, v_brand, v_owner, (v_base - 'source_kind') || jsonb_build_object('plan_post_id', (select id from public.plan_posts where strategy_id = v_s2))));
  perform isolation_test.record('plan', 'start_studio_job', 'postgres', 'a post of a failed plan is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('plan', 'start_studio_job', 'postgres', 'a refused start leaves no job behind', (select count(*) from public.jobs where org_id = v_g) = v_n);
  foreach v_k in array array['pp_owner','b_owner','anon'] loop
    foreach v_t in array array[
      format('update public.plan_posts set title = ''x'' where id = %L', v_p0), format('delete from public.plan_posts where id = %L', v_p0),
      format('insert into public.plan_posts (org_id, brand_id, strategy_id, position, title) values (%L, %L, %L, 9, ''x'')', v_g, v_brand, v_s),
      format('update public.content_items set plan_post_id = null where id = %L', v_item)
    ] loop
      select * into res from isolation_test.try(v_k, v_t);
      perform isolation_test.record('plan', 'plan_posts', v_k, 'the plan and its links are written by the server only', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || v_t));
    end loop;
  end loop;
  perform isolation_test.record('plan', 'plan_posts', 'pp_owner', 'positive control: a member reads the plan', isolation_test.count_as('pp_owner', format('select count(*)::int from public.plan_posts where strategy_id = %L', v_s)) = 4);
  perform isolation_test.record('plan', 'plan_posts', 'b_owner', 'a stranger reads nothing', isolation_test.count_as('b_owner', format('select count(*)::int from public.plan_posts where strategy_id = %L', v_s)) in (0, -1));

  -- ---- regenerating keeps what was begun --------------------------------------------------------------------------------
  -- p0 has a post, p1 a carousel, p2 a video that failed and left nothing, p3 was never touched
  update public.video_jobs set status = 'failed' where plan_post_id = v_p2;
  update public.strategies set content_calendar = '[
    {"scheduled_date":"2027-03-01","platform":"Instagram","content_type":"post","title":"New first"},
    {"scheduled_date":"2027-03-01","platform":"instagram","content_type":"story","title":"Extra on the first"},
    {"scheduled_date":"2027-03-02","platform":"linkedin","content_type":"post","title":"Other platform"},
    {"scheduled_date":"2027-03-04","platform":"instagram","content_type":"post","title":"Fourth day"}]' where id = v_s;
  select string_agg(title, '|' order by position) into v_t from public.plan_posts where strategy_id = v_s;
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'begun posts stay and take the place of one new post that day; the rest are replaced',
    v_t in ('First day|Extra on the first|Second day|Other platform|Fourth day', 'First day|Extra on the first|Other platform|Second day|Fourth day'), coalesce(v_t, '-'));
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'a post that stays keeps its id and its link',
    exists (select 1 from public.plan_posts where id = v_p0 and title = 'First day') and (select plan_post_id from public.content_items where id = v_item) = v_p0
    and not exists (select 1 from public.plan_posts where id in (v_p2, v_p3)));
  select array_length(array_agg(distinct position), 1) into v_n from public.plan_posts where strategy_id = v_s;
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'places have no gaps or doubles', v_n = 5 and (select max(position) from public.plan_posts where strategy_id = v_s) = 4);
  select * into res from isolation_test.try('postgres', format(v_brief, v_g, v_brand, v_owner, (v_base - 'source_kind') || jsonb_build_object('plan_post_id', v_p3)));
  perform isolation_test.record('plan', 'start_studio_job', 'postgres', 'a planned post that was replaced is refused, with what to do', res.state = 'P0001' and res.msg like '%Open the plan%', coalesce(res.msg, 'ACCEPTED'));
  update public.strategies set ai_summary = 'x' where id = v_s;
  perform isolation_test.record('plan', 'sync_plan_posts', 'postgres', 'other changes to the plan leave its posts alone', (select count(*) from public.plan_posts where strategy_id = v_s) = 5);

  -- ---- who may approve a plan -----------------------------------------------------------------------------------------------
  perform isolation_test.record('plan', 'can_approve_strategy', 'pp_owner', 'someone alone approves their own plan', isolation_test.count_as('pp_owner', format('select public.can_approve_strategy(%L)::int', v_s)) = 1);
  insert into public.memberships (org_id, user_id, role) values (v_g, v_admin, 'admin');
  select * into res from isolation_test.try('pp_owner', format('select public.approve_strategy(%L)', v_s));
  perform isolation_test.record('plan', 'approve_strategy', 'pp_owner', 'with another admin there, the maker does not approve it alone', res.state = '42501'
    and isolation_test.count_as('pp_owner', format('select public.can_approve_strategy(%L)::int', v_s)) = 0, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('plan', 'can_approve_strategy', 'b_owner', 'a stranger is told no', isolation_test.count_as('b_owner', format('select public.can_approve_strategy(%L)::int', v_s)) = 0);
  select * into res from isolation_test.try('pp_admin', format('select public.approve_strategy(%L)', v_s));
  perform isolation_test.record('plan', 'approve_strategy', 'pp_admin', 'the other admin does', res.state is null and (select status from public.strategies where id = v_s) = 'approved', coalesce(res.msg, ''));
  update public.strategies set status = 'completed' where id = v_s;
  update public.plan_limits set value = 0 where plan_id = 'trial' and key = 'maker_checker';
  select * into res from isolation_test.try('pp_owner', format('select public.approve_strategy(%L)', v_s));
  perform isolation_test.record('plan', 'approve_strategy', 'pp_owner', 'where no second person is asked for, the maker approves it', res.state is null, coalesce(res.msg, ''));
  update public.plan_limits set value = 1 where plan_id = 'trial' and key = 'maker_checker';

  -- ---- deleting a plan keeps the posts made from it --------------------------------------------------------------------------
  delete from public.strategies where id = v_s;
  perform isolation_test.record('plan', 'strategies', 'postgres', 'deleting a plan keeps the finished post', (select count(*) from public.content_items where id = v_item and plan_post_id is null) = 1
    and not exists (select 1 from public.plan_posts where strategy_id = v_s));
end;
$$;

-- Plan runs: one click makes a plan's posts, step by step, and stops where it should --------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_s uuid; v_draft uuid; v_run uuid; v_k text; v_q text; res record; v_n int; v_t text; v_job uuid; v_kind text;
  p uuid[]; v_day date := current_date; v_posts jsonb; v_row uuid; v_item uuid; v_bal int;
  v_start text := 'select public.start_plan_run(%L, %L, %L, ''editorial-photo'', ''gpt-image-2.6-flare'', %L::jsonb)';
begin
  insert into isolation_test.ids values ('pr_owner', '71000000-0000-0000-0000-000000000001');
  v_owner := isolation_test.id('pr_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pr_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('pr_owner', $q$select public.create_organization('Org Run','iso-org-run')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-run';
  select id into v_brand from public.brands where org_id = v_g limit 1;
  insert into public.strategies (org_id, brand_id, status, scope, created_by, content_calendar) values (v_g, v_brand, 'approved', 'month', v_owner, jsonb_build_array(
    jsonb_build_object('scheduled_date', v_day, 'platform', 'instagram', 'content_type', 'post', 'title', 'Picture'),
    jsonb_build_object('scheduled_date', v_day + 1, 'platform', 'linkedin', 'content_type', 'carousel', 'title', 'Slides'),
    jsonb_build_object('scheduled_date', v_day + 2, 'platform', 'youtube', 'content_type', 'video', 'title', 'Video'),
    jsonb_build_object('scheduled_date', v_day + 3, 'platform', 'x', 'content_type', 'post', 'title', 'Fourth'),
    jsonb_build_object('scheduled_date', v_day + 20, 'platform', 'x', 'content_type', 'post', 'title', 'Later'))) returning id into v_s;
  select array_agg(id order by position) into p from public.plan_posts where strategy_id = v_s;
  select jsonb_agg(jsonb_build_object('id', x.id, 'kind', (array['picture','carousel','video','picture','picture'])[x.position + 1], 'platform', x.platform, 'aspect_ratio', '4:5',
    'make_on', greatest(v_day, x.scheduled_date - 7), 'credits', (array[7,1,1,7,7])[x.position + 1])) into v_posts from public.plan_posts x where x.strategy_id = v_s;

  -- ---- who may start it, and what is refused --------------------------------------------------------------------------------
  foreach v_k in array array['pr_owner','b_owner','anon'] loop
    foreach v_q in array array[format(v_start, v_g, v_s, v_owner, v_posts), format('select public.set_plan_run(%L, %L, %L, false)', v_g, v_s, v_owner), 'select * from public.plan_run_next()',
      format('insert into public.plan_runs (org_id, brand_id, strategy_id, style_id, model) values (%L, %L, %L, ''a'', ''b'')', v_g, v_brand, v_s)] loop
      select * into res from isolation_test.try(v_k, v_q);
      perform isolation_test.record('plan_run', 'server only', v_k, 'browsers cannot start, stop or move it', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || v_q));
    end loop;
  end loop;
  insert into public.strategies (org_id, brand_id, status, scope, content_calendar) values (v_g, v_brand, 'completed', 'day', '[{"title":"T","platform":"x"}]') returning id into v_draft;
  select * into res from isolation_test.try('postgres', format(v_start, v_g, v_draft, v_owner, (select jsonb_agg(jsonb_build_object('id', id, 'kind', 'picture', 'platform', 'x', 'aspect_ratio', '1:1', 'make_on', v_day, 'credits', 7)) from public.plan_posts where strategy_id = v_draft)));
  perform isolation_test.record('plan_run', 'start_plan_run', 'postgres', 'a plan nobody approved is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format(v_start, isolation_test.id('org_b'), v_s, v_owner, v_posts));
  perform isolation_test.record('plan_run', 'start_plan_run', 'postgres', 'another workspace''s plan is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format(v_start, v_g, v_s, v_owner, v_posts || jsonb_build_array(jsonb_build_object('id', (select id from public.plan_posts where strategy_id = v_draft), 'kind', 'picture', 'platform', 'x', 'aspect_ratio', '1:1', 'make_on', v_day, 'credits', 7))));
  perform isolation_test.record('plan_run', 'start_plan_run', 'postgres', 'a post of another plan is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format(v_start, v_g, v_s, v_owner, '[]'));
  perform isolation_test.record('plan_run', 'start_plan_run', 'postgres', 'nothing to make is said', res.state = 'P0001' and not exists (select 1 from public.plan_runs where org_id = v_g), coalesce(res.msg, 'ACCEPTED'));

  -- ---- the first steps ------------------------------------------------------------------------------------------------------
  v_run := public.start_plan_run(v_g, v_s, v_owner, 'editorial-photo', 'gpt-image-2.6-flare', v_posts);
  select string_agg(kind, '|' order by kind) into v_t from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'three posts at a time, each with its first step', v_t = 'carousel.outline|carousel.outline|studio.brief', coalesce(v_t, '-'));
  select count(*) into v_n from public.plan_run_next();
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'asking again while they run starts nothing', v_n = 0 and (select count(*) from public.jobs where org_id = v_g) = 3, 'returned=' || v_n);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'the work belongs to the planned posts', (select plan_post_id from public.studio_jobs where org_id = v_g) = p[1]
    and (select count(*) from public.carousel_jobs where org_id = v_g and plan_post_id in (p[2], p[3])) = 2);
  perform isolation_test.record('plan_run', 'plan_run_posts', 'pr_owner', 'positive control: a member sees how it is going', isolation_test.count_as('pr_owner', format('select count(*)::int from public.plan_run_posts where run_id = %L', v_run)) = 5);
  perform isolation_test.record('plan_run', 'plan_run_posts', 'b_owner', 'a stranger sees nothing', isolation_test.count_as('b_owner', 'select count(*)::int from public.plan_run_posts where org_id = ' || quote_literal(v_g)) in (0, -1));

  -- a queue that lost a job gets it again, once
  update public.plan_run_posts set sent_at = now() - interval '11 minutes' where plan_post_id = p[1];
  select count(*), min(kind) into v_n, v_t from public.plan_run_next();
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'a job the queue lost is handed over again, not made twice', v_n = 1 and v_t = 'studio.brief' and (select count(*) from public.jobs where org_id = v_g) = 3
    and not exists (select 1 from public.plan_run_next()));

  -- ---- picture: words, picture, saved -----------------------------------------------------------------------------------------
  update public.jobs set status = 'done' where id = (select job_id from public.plan_run_posts where plan_post_id = p[1]) returning id into v_job;
  update public.studio_jobs set status = 'draft_ready', image_prompt = 'A picture of a thing', copy = '{"hook":"Hook","body":"Body"}' where org_id = v_g;
  select string_agg(kind, '|') into v_t from public.plan_run_next(null, v_job);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'after the words comes the picture', v_t = 'studio.generate', coalesce(v_t, '-'));
  select job_id into v_job from public.plan_run_posts where plan_post_id = p[1];
  update public.jobs set status = 'done' where id = v_job;
  update public.studio_jobs set status = 'done', outputs = jsonb_build_array(jsonb_build_object('path', 'org/' || v_g || '/a.jpg', 'thumb_path', 'org/' || v_g || '/at.jpg', 'width', 10, 'height', 10)) where org_id = v_g;
  select string_agg(kind, '|') into v_t from public.plan_run_next(null, v_job);
  select id into v_item from public.content_items where plan_post_id = p[1] and status = 'ready' and created_by = v_owner;
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'the finished picture is saved for review, and the next post begins', v_item is not null and (select state from public.plan_run_posts where plan_post_id = p[1]) = 'done' and v_t = 'studio.brief', coalesce(v_t, '-'));

  -- ---- carousel and video: slides are drawn by the app -------------------------------------------------------------------------
  update public.jobs j set status = 'done' from public.plan_run_posts q where q.job_id = j.id and q.plan_post_id in (p[2], p[3]);
  update public.carousel_jobs set status = 'draft_ready', outline = '[{"type":"cover","headline":"Head"},{"type":"step"},{"type":"cta"}]' where org_id = v_g;
  select string_agg(kind, '|' order by kind) into v_t from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'slides become a carousel, or an animated video without AI clips', v_t = 'carousel.render|video.motion' and not exists (select 1 from public.video_jobs where org_id = v_g and mode <> 'motion'), coalesce(v_t, '-'));
  update public.jobs j set status = 'done' from public.plan_run_posts q where q.job_id = j.id and q.plan_post_id in (p[2], p[3]);
  update public.carousel_jobs set status = 'done', outputs = jsonb_build_object('slides', jsonb_build_array(jsonb_build_object('idx', 0, 'png_path', 'org/' || v_g || '/s.png', 'thumb_path', 'org/' || v_g || '/st.jpg'))) where plan_post_id = p[2];
  update public.video_jobs set status = 'done', outputs = jsonb_build_object('video_path', 'org/' || isolation_test.id('org_b') || '/v.mp4') where org_id = v_g;
  perform public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'the carousel is saved', (select type from public.content_items where plan_post_id = p[2]) = 'carousel');
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'a file outside the workspace is never saved, and only that post fails', not exists (select 1 from public.content_items where plan_post_id = p[3])
    and (select state || error_message from public.plan_run_posts where plan_post_id = p[3]) like 'failed%outside%' and (select status from public.plan_runs where id = v_run) = 'running');

  -- ---- trying again keeps what was finished ------------------------------------------------------------------------------------
  update public.video_jobs set outputs = jsonb_build_object('video_path', 'org/' || v_g || '/v.mp4', 'thumb_path', 'org/' || v_g || '/vt.jpg') where org_id = v_g;
  select count(*) into v_n from public.jobs where org_id = v_g;
  perform public.start_plan_run(v_g, v_s, v_owner, 'editorial-photo', 'gpt-image-2.6-flare', (select jsonb_agg(x) from jsonb_array_elements(v_posts) x where (x->>'id')::uuid = p[3]));
  perform public.plan_run_next(v_run); perform public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'start_plan_run', 'postgres', 'trying again saves the finished video instead of paying for a new one', (select type from public.content_items where plan_post_id = p[3]) = 'video' and (select count(*) from public.jobs where org_id = v_g) = v_n);

  -- ---- stop, and carry on --------------------------------------------------------------------------------------------------------
  perform public.set_plan_run(v_g, v_s, v_owner, false);
  update public.jobs j set status = 'done' from public.plan_run_posts q where q.job_id = j.id and q.plan_post_id = p[4];
  update public.studio_jobs set status = 'draft_ready', image_prompt = 'A picture of a thing' where plan_post_id = p[4];
  select count(*) into v_n from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'set_plan_run', 'postgres', 'after a stop no new step is paid for, and the post waits', v_n = 0 and (select state from public.plan_run_posts where plan_post_id = p[4]) = 'waiting', 'returned=' || v_n);
  perform isolation_test.record('plan_run', 'set_plan_run', 'postgres', 'another workspace cannot carry it on', public.set_plan_run(isolation_test.id('org_b'), v_s, v_owner, true) is null);
  perform public.set_plan_run(v_g, v_s, v_owner, true);
  select string_agg(kind, '|') into v_t from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'set_plan_run', 'postgres', 'carrying on starts from where it was', v_t = 'studio.generate', coalesce(v_t, '-'));
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'a post three weeks away is not made yet', (select state from public.plan_run_posts where plan_post_id = p[5]) = 'waiting' and (select make_on from public.plan_run_posts where plan_post_id = p[5]) = v_day + 13);

  -- ---- a failure is told, with its reason, and only once --------------------------------------------------------------------------
  update public.jobs j set status = 'failed', error_code = 'PROVIDER_ERROR' from public.plan_run_posts q where q.job_id = j.id and q.plan_post_id = p[4];
  update public.studio_jobs set status = 'failed', error_message = 'The service was down.' where plan_post_id = p[4];
  select string_agg(kind, '|') into v_t from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'a hiccup is tried once more by itself, from the step that failed', v_t = 'studio.generate' and (select tries from public.plan_run_posts where plan_post_id = p[4]) = 1
    and (select count(*) from public.studio_jobs where plan_post_id = p[4]) = 1, coalesce(v_t, '-'));
  update public.jobs j set status = 'failed', error_code = 'PROVIDER_ERROR' from public.plan_run_posts q where q.job_id = j.id and q.plan_post_id = p[4];
  update public.studio_jobs set status = 'failed', error_message = 'The picture was refused.' where plan_post_id = p[4];
  perform public.plan_run_next(v_run); perform public.plan_run_next(v_run);
  select count(*), string_agg(title || ': ' || body, ' / ' order by title) into v_n, v_t from public.notifications where org_id = v_g and type = 'plan_posts_made';
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'the person is told once at each halt: what is ready, then what failed and why', v_n = 2 and v_t like '3 posts are ready%approves it.%A post could not be made%The picture was refused.%', v_n || ' ' || coalesce(v_t, '-'));

  -- ---- credits, the pause switch and a replaced plan ---------------------------------------------------------------------------------
  update public.plan_run_posts set make_on = v_day where plan_post_id = p[5];
  update public.organizations set ai_paused = true where id = v_g;
  select count(*) into v_n from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'while AI spending is paused nothing starts, and the run waits', v_n = 0 and (select status from public.plan_runs where id = v_run) = 'running');
  update public.organizations set ai_paused = false where id = v_g;
  select sum(amount) into v_bal from public.credit_ledger where org_id = v_g;
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'expire', -(v_bal - 6), 'iso-run');
  select count(*) into v_n from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'with too few credits it stops before starting, and says so', v_n = 0 and (select status || stop_reason from public.plan_runs where id = v_run) like 'stopped%credits%'
    and (select count(*) from public.notifications where org_id = v_g and type = 'plan_posts_made' and title like '%stopped%') = 1);
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'grant', 100, 'iso-run-2');
  perform public.set_plan_run(v_g, v_s, v_owner, true);
  update public.strategies set status = 'completed' where id = v_s;
  select count(*) into v_n from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'a plan that is no longer approved is not made further', v_n = 0 and (select stop_reason from public.plan_runs where id = v_run) like '%no longer%');
  update public.strategies set status = 'approved' where id = v_s;
  perform public.set_plan_run(v_g, v_s, v_owner, true);

  -- ---- a post made by hand stands; one whose day passed costs nothing; then it is done -------------------------------------------------
  select row_id into v_row from public.start_studio_job('studio.brief', v_g, v_brand, v_owner, jsonb_build_object('topic', 'T', 'platform', 'x', 'aspect_ratio', '1:1', 'style_id', 'editorial-photo', 'model', 'm', 'plan_post_id', p[5]));
  select count(*) into v_n from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'a post someone began by hand is left to them', v_n = 0 and not exists (select 1 from public.plan_run_posts where plan_post_id = p[5]));
  delete from public.studio_jobs where id = v_row;
  update public.plan_posts set scheduled_date = v_day - 1 where id = p[5];
  perform public.start_plan_run(v_g, v_s, v_owner, 'editorial-photo', 'gpt-image-2.6-flare', (select jsonb_agg(x || jsonb_build_object('make_on', v_day)) from jsonb_array_elements(v_posts) x where (x->>'id')::uuid = p[5]));
  select count(*) into v_n from public.plan_run_next(v_run);
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'a post whose day has passed is not paid for', v_n = 0 and (select error_message from public.plan_run_posts where plan_post_id = p[5]) like '%day passed%');
  perform isolation_test.record('plan_run', 'plan_run_next', 'postgres', 'with nothing left it is done', (select status from public.plan_runs where id = v_run) = 'done', (select status from public.plan_runs where id = v_run));

  -- ---- the buttons for saving still check who is asking -------------------------------------------------------------------------------
  select id into v_row from public.carousel_jobs where plan_post_id = p[2];
  select * into res from isolation_test.try('b_owner', format('select public.save_carousel_to_content(%L)', v_row));
  perform isolation_test.record('plan_run', 'save_carousel_to_content', 'b_owner', 'another workspace''s carousel is refused', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('pr_owner', format('select public.save_carousel_to_content(%L)', v_row));
  perform isolation_test.record('plan_run', 'save_carousel_to_content', 'pr_owner', 'saving again updates the same post', res.state is null and (select count(*) from public.content_items where carousel_job_id = v_row) = 1, coalesce(res.msg, ''));
  select id into v_row from public.video_jobs where org_id = v_g;
  select * into res from isolation_test.try('b_owner', format('select public.save_video_to_content(%L)', v_row));
  perform isolation_test.record('plan_run', 'save_video_to_content', 'b_owner', 'another workspace''s video is refused', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
end;
$$;

-- The Create screen: one sentence, three ideas, a finished post -----------------------------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_k text; v_q text; res record; r record; v_n int; v_t text; v_job uuid; v_d uuid; v_d2 uuid; v_row uuid; v_s uuid; v_p uuid; v_sig uuid;
  v_ask jsonb := '{"ask":"We open on Sundays now, 20% off","platforms":["instagram","x"],"formats":["picture","slides"]}';
  v_ideas jsonb := '[{"format":"picture","title":"Sunday bread","look":"Warm film photo"},{"format":"slides","title":"Five reasons","slides":4},{"format":"picture","title":"The queue","look":"Flat drawing"}]';
  v_set jsonb := '{"model":"gpt-image-2.6-flare","aspect_ratio":"4:5","variant_count":2,"also":[{"platform":"x","aspect_ratio":"1:1"}]}';
  v_ideas_sql text := 'select * from public.start_create_ideas(%L, %L, %L, %L::jsonb)';
  v_post_sql text := 'select * from public.start_create_post(%L, %L, %L, %s, %L::jsonb)';
begin
  insert into isolation_test.ids values ('cr_owner', '71000000-0000-0000-0000-000000000077');
  v_owner := isolation_test.id('cr_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cr_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('cr_owner', $q$select public.create_organization('Org Create','iso-org-create')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-create';
  select id into v_brand from public.brands where org_id = v_g limit 1;

  -- ---- who may use it, and what is refused ------------------------------------------------------------------------------------
  foreach v_k in array array['cr_owner','b_owner','anon'] loop
    foreach v_q in array array[format(v_ideas_sql, v_g, v_brand, v_owner, v_ask), format(v_post_sql, v_g, v_owner, gen_random_uuid(), 0, v_set), 'select * from public.create_next()',
      format('insert into public.create_drafts (org_id, brand_id, ask, platforms, formats) values (%L, %L, ''a'', ''{x}'', ''{picture}'')', v_g, v_brand)] loop
      select * into res from isolation_test.try(v_k, v_q);
      perform isolation_test.record('create', 'server only', v_k, 'browsers cannot start, pick or move it', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || v_q));
    end loop;
  end loop;
  insert into public.media_assets (org_id, brand_id, kind, path, content_type, size_bytes) values (isolation_test.id('org_b'), isolation_test.id('brand_b'), 'reference-image', 'org/' || isolation_test.id('org_b') || '/iso-create.jpg', 'image/jpeg', 10);
  insert into public.media_assets (org_id, brand_id, kind, path, content_type, size_bytes) values (v_g, v_brand, 'reference-image', 'org/' || v_g || '/thing.jpg', 'image/jpeg', 10), (v_g, v_brand, 'ticket-file', 'org/' || v_g || '/chat.pdf', 'application/pdf', 10), (v_g, v_brand, 'pdf', 'org/' || v_g || '/menu.pdf', 'application/pdf', 10);
  for r in select * from (values
      ('another workspace''s brand', v_ask, isolation_test.id('brand_b')),
      ('an empty request', v_ask || '{"ask":"  "}', v_brand),
      ('a platform that takes no pictures', v_ask || '{"platforms":["youtube"]}', v_brand),
      ('the same platform twice', v_ask || '{"platforms":["x","x"]}', v_brand),
      ('no platform', v_ask || '{"platforms":[]}', v_brand),
      ('a format nobody offers', v_ask || '{"formats":["audio"]}', v_brand),
      ('another workspace''s file', v_ask || jsonb_build_object('file_path', 'org/' || isolation_test.id('org_b') || '/iso-create.jpg'), v_brand),
      ('a file from a task', v_ask || jsonb_build_object('file_path', 'org/' || v_g || '/chat.pdf'), v_brand),
      ('another workspace''s trend', v_ask || jsonb_build_object('source_kind', 'trend', 'signal_id', (select id from public.trend_signals where org_id = isolation_test.id('org_b') limit 1)), v_brand),
      ('another workspace''s planned post', v_ask || jsonb_build_object('source_kind', 'strategy', 'plan_post_id', (select id from public.plan_posts where org_id = isolation_test.id('org_b') limit 1)), v_brand),
      ('another workspace''s published post', v_ask || jsonb_build_object('source_kind', 'post', 'post_id', (select id from public.scheduled_posts where org_id = isolation_test.id('org_b') limit 1)), v_brand),
      ('another workspace''s draft', jsonb_build_object('draft_id', (select id from public.create_drafts where org_id = isolation_test.id('org_b'))), v_brand)) as t(what, input, brand) loop
    select * into res from isolation_test.try('postgres', format(v_ideas_sql, v_g, r.brand, v_owner, r.input));
    perform isolation_test.record('create', 'start_create_ideas', 'postgres', 'refused: ' || r.what, res.state = 'P0001', coalesce(res.state || ' ' || res.msg, 'ACCEPTED'));
  end loop;
  perform isolation_test.record('create', 'start_create_ideas', 'postgres', 'nothing refused leaves a draft or a job', not exists (select 1 from public.create_drafts where org_id = v_g) and not exists (select 1 from public.jobs where org_id = v_g and kind = 'create.ideas'));

  -- ---- asking, and the three ideas ----------------------------------------------------------------------------------------------
  select job_id, row_id into v_job, v_d from public.start_create_ideas(v_g, v_brand, v_owner, v_ask || jsonb_build_object('file_path', 'org/' || v_g || '/thing.jpg', 'file_name', 'thing.jpg'));
  perform isolation_test.record('create', 'start_create_ideas', 'postgres', 'one job that carries only the id', (select kind || status || input_ref::text from public.jobs where id = v_job) = 'create.ideasqueued' || jsonb_build_object('draft_id', v_d)::text
    and (select status || file_kind || style_id || platforms[1] from public.create_drafts where id = v_d) = 'thinkingpicturebrandinstagram');
  perform isolation_test.record('create', 'create_drafts', 'cr_owner', 'positive control: a member sees it', isolation_test.count_as('cr_owner', format('select count(*)::int from public.create_drafts where id = %L', v_d)) = 1);
  perform isolation_test.record('create', 'create_drafts', 'b_owner', 'a stranger sees nothing', isolation_test.count_as('b_owner', format('select count(*)::int from public.create_drafts where org_id = %L', v_g)) in (0, -1));
  select * into res from isolation_test.try('postgres', format(v_ideas_sql, v_g, v_brand, v_owner, jsonb_build_object('draft_id', v_d)));
  perform isolation_test.record('create', 'start_create_ideas', 'postgres', 'a second click while it thinks pays for nothing', res.state = 'P0001' and (select count(*) from public.jobs where org_id = v_g) = 1, coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format(v_post_sql, v_g, v_owner, v_d, 0, v_set));
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'nothing can be picked before the ideas are there', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  -- a worker that died
  update public.jobs set status = 'running', started_at = now() - interval '1 hour', heartbeat_at = now() - interval '1 hour', created_at = now() - interval '1 hour' where id = v_job;
  perform public.rescue_stuck_jobs(10);
  perform isolation_test.record('create', 'rescue_stuck_jobs', 'postgres', 'a worker that died while thinking is told', (select status || error_message from public.create_drafts where id = v_d) like 'failed%try again%');
  select job_id, row_id into v_job, v_d2 from public.start_create_ideas(v_g, v_brand, v_owner, jsonb_build_object('draft_id', v_d));
  perform isolation_test.record('create', 'start_create_ideas', 'postgres', 'trying again uses the same draft', v_d2 = v_d and (select status = 'thinking' and error_message is null from public.create_drafts where id = v_d));
  update public.jobs set status = 'done' where id = v_job; update public.create_drafts set status = 'ready', ideas = v_ideas where id = v_d;
  select job_id, row_id into v_job, v_d2 from public.start_create_ideas(v_g, v_brand, v_owner, jsonb_build_object('draft_id', v_d, 'note', 'Shorter please'));
  perform isolation_test.record('create', 'start_create_ideas', 'postgres', 'a change asked for before picking stays with the draft', v_d2 = v_d and (select notes from public.create_drafts where id = v_d) = '["Shorter please"]');
  update public.jobs set status = 'done' where id = v_job; update public.create_drafts set status = 'ready' where id = v_d;

  -- ---- a picture, step by step ------------------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('postgres', format(v_post_sql, isolation_test.id('org_b'), v_owner, v_d, 0, v_set));
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'another workspace cannot pick from it', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format(v_post_sql, v_g, v_owner, v_d, 3, v_set));
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'an idea that is not there is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select kind, job_id, row_id into v_k, v_job, v_d2 from public.start_create_post(v_g, v_owner, v_d, 0, v_set);
  select * into r from public.studio_jobs where org_id = v_g;
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'the words come first, with the idea''s look, every platform and the picture to show', v_k = 'studio.brief' and v_d2 = v_d and r.topic = 'Sunday bread' and r.style_id = 'own' and r.look->>'text' = 'Warm film photo'
    and r.platform = 'instagram' and r.variant_count = 2 and jsonb_array_length(r.versions) = 1 and r.reference_media_path = 'org/' || v_g || '/thing.jpg' and r.reference_use = 'show' and r.created_by = v_owner, v_k || ' ' || r.topic || ' ' || r.style_id);
  select * into res from isolation_test.try('postgres', format(v_post_sql, v_g, v_owner, v_d, 0, v_set));
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'a second click pays for nothing', res.state = 'P0001' and (select count(*) from public.studio_jobs where org_id = v_g) = 1, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('create', 'create_next', 'postgres', 'while a step runs nothing is started', not exists (select 1 from public.create_next()));
  update public.create_drafts set sent_at = now() - interval '11 minutes' where id = v_d;
  select count(*), min(kind) into v_n, v_t from public.create_next();
  perform isolation_test.record('create', 'create_next', 'postgres', 'a job the queue lost is handed over again, once', v_n = 1 and v_t = 'studio.brief' and not exists (select 1 from public.create_next()));
  update public.jobs set status = 'done' where id = v_job; update public.studio_jobs set status = 'draft_ready', image_prompt = 'Bread' where org_id = v_g;
  select string_agg(kind, '|') into v_t from public.create_next(v_job);
  perform isolation_test.record('create', 'create_next', 'postgres', 'after the words comes the picture', v_t = 'studio.generate', coalesce(v_t, '-'));
  -- a hiccup once by itself, then the reason
  select job_id into v_job from public.create_drafts where id = v_d;
  update public.jobs set status = 'failed', error_code = 'PROVIDER_ERROR' where id = v_job; update public.studio_jobs set status = 'failed', error_message = 'The service was down.' where org_id = v_g;
  select string_agg(kind, '|') into v_t from public.create_next(v_job);
  perform isolation_test.record('create', 'create_next', 'postgres', 'a hiccup is tried once more by itself, from the step that failed', v_t = 'studio.generate' and (select count(*) from public.studio_jobs where org_id = v_g) = 1, coalesce(v_t, '-'));
  select job_id into v_job from public.create_drafts where id = v_d;
  update public.jobs set status = 'failed', error_code = 'PROVIDER_ERROR' where id = v_job; update public.studio_jobs set status = 'failed', error_message = 'The picture was refused.' where org_id = v_g;
  select count(*) into v_n from public.create_next(v_job);
  perform isolation_test.record('create', 'create_next', 'postgres', 'the second time it stops and gives the reason', v_n = 0 and (select status || error_message from public.create_drafts where id = v_d) = 'failedThe picture was refused.');
  select kind, job_id, row_id into v_k, v_job, v_d2 from public.start_create_post(v_g, v_owner, v_d, 0, v_set);
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'trying again does not pay for the words twice', v_k = 'studio.generate' and v_d2 = v_d and (select count(*) from public.studio_jobs where org_id = v_g) = 1, v_k);
  update public.jobs set status = 'done' where id = v_job; update public.studio_jobs set status = 'done' where org_id = v_g;
  select count(*) into v_n from public.create_next(v_job);
  perform isolation_test.record('create', 'create_next', 'postgres', 'then it is done', v_n = 0 and (select status from public.create_drafts where id = v_d) = 'done');

  -- ---- a second idea is a second post ------------------------------------------------------------------------------------------------
  select kind, job_id, row_id into v_k, v_job, v_d2 from public.start_create_post(v_g, v_owner, v_d, 1, v_set);
  select id, slide_count into v_row, v_n from public.carousel_jobs where org_id = v_g;
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'slides begin with their outline, in a draft of their own', v_k = 'carousel.outline' and v_n = 4 and v_d2 <> v_d and (select status = 'done' and picked = 0 from public.create_drafts where id = v_d)
    and (select status = 'making' and picked = 1 and studio_job_id is null and carousel_job_id = v_row from public.create_drafts where id = v_d2), v_k || ' ' || v_n);
  update public.jobs set status = 'done' where id = v_job; update public.carousel_jobs set status = 'draft_ready', outline = '[{"type":"cover"},{"type":"step"},{"type":"cta"}]' where id = v_row;
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform) values (v_g, v_brand, 'rendering', 'One', 'x'), (v_g, v_brand, 'rendering', 'Two', 'x');
  select count(*) into v_n from public.create_next(v_job);
  perform isolation_test.record('create', 'create_next', 'postgres', 'with two carousels being drawn it waits its turn', v_n = 0 and (select status from public.create_drafts where id = v_d2) = 'making');
  delete from public.carousel_jobs where org_id = v_g and status = 'rendering';
  select string_agg(kind, '|') into v_t from public.create_next();
  perform isolation_test.record('create', 'create_next', 'postgres', 'then the slides are drawn, also as a PDF', v_t = 'carousel.render' and (select exports @> '{png,pdf}' from public.carousel_jobs where id = v_row), coalesce(v_t, '-'));
  delete from public.carousel_jobs where id = v_row; update public.jobs set status = 'done' where org_id = v_g;
  perform public.create_next();
  perform isolation_test.record('create', 'create_next', 'postgres', 'work that was deleted is said, not waited for', (select status || error_message from public.create_drafts where id = v_d2) like 'failed%deleted%');

  -- ---- from a plan and from a trend -----------------------------------------------------------------------------------------------------
  insert into public.strategies (org_id, brand_id, status, scope, created_by, content_calendar) values (v_g, v_brand, 'approved', 'month', v_owner, '[{"title":"A","platform":"x"},{"title":"B","platform":"linkedin"}]') returning id into v_s;
  select id into v_p from public.plan_posts where strategy_id = v_s and position = 1;
  select row_id into v_d from public.start_create_ideas(v_g, v_brand, v_owner, v_ask || jsonb_build_object('source_kind', 'strategy', 'plan_post_id', v_p));
  update public.create_drafts set status = 'ready', ideas = v_ideas where id = v_d;
  perform public.start_create_post(v_g, v_owner, v_d, 2, v_set);
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'a planned post is ticked off in the plan', (select plan_post_id from public.studio_jobs where topic = 'The queue') = v_p and private.plan_post_begun(v_p));
  insert into public.trend_runs (org_id, brand_id, status) values (v_g, v_brand, 'completed') returning id into v_row;
  insert into public.trend_signals (org_id, brand_id, run_id, source, topic, relevance_score) values (v_g, v_brand, v_row, 'Reddit', 'Sourdough', 60) returning id into v_sig;
  select row_id into v_d from public.start_create_ideas(v_g, v_brand, v_owner, v_ask || jsonb_build_object('source_kind', 'trend', 'signal_id', v_sig, 'style_id', 'own', 'look_text', 'Mine', 'file_path', 'org/' || v_g || '/menu.pdf'));
  update public.create_drafts set status = 'ready', ideas = v_ideas where id = v_d;
  delete from public.studio_jobs where org_id = v_g;
  perform public.start_create_post(v_g, v_owner, v_d, 0, v_set);
  select * into r from public.studio_jobs where org_id = v_g;
  perform isolation_test.record('create', 'start_create_post', 'postgres', 'a trend goes along, a look in own words wins, and a PDF is never sent as a picture', r.source_kind = 'trend' and r.source_ref->>'signal_id' = v_sig::text and r.look->>'text' = 'Mine' and r.reference_media_path is null, r.source_kind);
  update public.organizations set status = 'suspended' where id = v_g;
  select * into res from isolation_test.try('postgres', format(v_ideas_sql, v_g, v_brand, v_owner, v_ask));
  perform isolation_test.record('create', 'start_create_ideas', 'postgres', 'a suspended workspace makes nothing', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.organizations set status = 'active' where id = v_g;
end;
$$;

-- Plans that make themselves: when, for whom, within which limit, and when it stops --------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_mate uuid; v_r uuid; v_k text; v_q text; res record; v_n int; v_t text; v_job uuid; v_s uuid; v_day date := current_date; v_bal int; v_sig uuid; v_scan uuid;
  v_set jsonb := jsonb_build_object('scope', 'week', 'first_start', v_day + 3, 'goal', 'leads', 'goal_target', 12, 'ai', 'openai', 'fresh_trends', true, 'trend_sources', '["Reddit"]'::jsonb, 'plan_credits', 18, 'trend_credits', 5, 'monthly_limit', 60);
begin
  insert into isolation_test.ids values ('rep_owner', '73000000-0000-0000-0000-000000000001'), ('rep_mate', '73000000-0000-0000-0000-000000000002');
  v_owner := isolation_test.id('rep_owner'); v_mate := isolation_test.id('rep_mate');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  select x.u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', x.e, '', now(), '{}', '{}', now(), now() from (values (v_owner, 'rep_owner@isolation.test'), (v_mate, 'rep_mate@isolation.test')) x(u, e);
  select * into res from isolation_test.try('rep_owner', $q$select public.create_organization('Org Repeat','iso-org-repeat')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-repeat';
  select id into v_brand from public.brands where org_id = v_g limit 1;
  insert into public.memberships (org_id, user_id, role) values (v_g, v_mate, 'editor');
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'grant', 1000, 'iso-repeat');

  -- ---- who may ----------------------------------------------------------------------------------------------------------------
  foreach v_k in array array['rep_owner','b_owner','anon'] loop
    foreach v_q in array array[format('select public.set_plan_repeat(%L, %L, %L, %L)', v_g, v_brand, v_owner, v_set), format('select public.make_next_plan_now(%L, %L, %L)', v_g, v_brand, v_owner), 'select * from public.plan_repeat_next()',
      format('insert into public.plan_repeats (org_id, brand_id, scope, next_start, start_day, plan_credits, monthly_limit) values (%L, %L, ''week'', current_date, 1, 1, 9)', v_g, v_brand)] loop
      select * into res from isolation_test.try(v_k, v_q);
      perform isolation_test.record('plan_repeat', 'server only', v_k, 'browsers cannot turn it on, start it or move it', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || v_q));
    end loop;
  end loop;
  select * into res from isolation_test.try('postgres', format('select public.set_plan_repeat(%L, %L, %L, %L)', v_g, v_brand, v_mate, v_set));
  perform isolation_test.record('plan_repeat', 'set_plan_repeat', 'postgres', 'an editor cannot let it spend by itself', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.set_plan_repeat(%L, %L, %L, %L)', v_g, isolation_test.id('brand_b'), v_owner, v_set));
  perform isolation_test.record('plan_repeat', 'set_plan_repeat', 'postgres', 'another workspace''s brand is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.set_plan_repeat(%L, %L, %L, %L)', v_g, v_brand, v_owner, v_set || '{"monthly_limit": 22}'));
  perform isolation_test.record('plan_repeat', 'set_plan_repeat', 'postgres', 'a limit below the price of one plan is refused, with the number', res.state = 'P0001' and res.msg like '%up to 23 credits%', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.set_plan_repeat(%L, %L, %L, %L)', v_g, v_brand, v_owner, v_set || jsonb_build_object('first_start', v_day)));
  perform isolation_test.record('plan_repeat', 'set_plan_repeat', 'postgres', 'a first day that is not ahead is refused', res.state = 'P0001' and not exists (select 1 from public.plan_repeats where org_id = v_g), coalesce(res.msg, 'ACCEPTED'));

  -- ---- not before its day, then a scan first --------------------------------------------------------------------------------------
  v_r := public.set_plan_repeat(v_g, v_brand, v_owner, v_set || jsonb_build_object('first_start', v_day + 4));
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'four days ahead nothing is made yet', v_n = 0 and not exists (select 1 from public.jobs where org_id = v_g));
  perform public.set_plan_repeat(v_g, v_brand, v_owner, v_set);
  insert into public.intelligence_reports (org_id, brand_id, status, full_report, search_topics) values (v_g, v_brand, 'completed', 'R', '{bread}');
  select string_agg(kind, '|') into v_t from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'three days ahead it starts, with a trend scan for the report''s topics', v_t = 'trends.scan'
    and (select input_ref->'topics'->>0 || (input_ref->'sources'->>0) from public.jobs where org_id = v_g) = 'breadReddit', coalesce(v_t, '-'));
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'asking again while it runs starts nothing, and the next start is a week later', v_n = 0 and (select count(*) from public.jobs where org_id = v_g) = 1 and (select next_start from public.plan_repeats where id = v_r) = v_day + 10);
  perform isolation_test.record('plan_repeat', 'plan_repeats', 'rep_mate', 'positive control: a member sees it', isolation_test.count_as('rep_mate', format('select count(*)::int from public.plan_repeats where id = %L', v_r)) = 1 and isolation_test.count_as('rep_mate', format('select count(*)::int from public.plan_repeat_runs where repeat_id = %L', v_r)) = 1);
  perform isolation_test.record('plan_repeat', 'plan_repeat_spent', 'b_owner', 'a stranger cannot read what it spent', isolation_test.count_as('b_owner', format('select coalesce(public.plan_repeat_spent(%L), -5)', v_r)) in (-5, -1));

  -- ---- then the plan, on the newest strong trends --------------------------------------------------------------------------------
  select id, job_id into v_scan, v_job from public.trend_runs where org_id = v_g;
  insert into public.trend_signals (org_id, brand_id, run_id, source, topic, relevance_score) select v_g, v_brand, v_scan, 'Reddit', 'T' || n, n * 10 from generate_series(1, 7) n;
  select id into v_sig from public.trend_signals where org_id = v_g and topic = 'T7';
  update public.jobs set status = 'done', cost_credits = 4 where id = v_job;
  select string_agg(kind, '|') into v_t from public.plan_repeat_next(v_job);
  select strategy_id, plan_job_id into v_s, v_job from public.plan_repeat_runs where repeat_id = v_r;
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'after the scan the plan is written, for its own first day, with the person''s goal', v_t = 'strategy.generate'
    and (select s.starts_on = v_day + 3 and s.goal = 'leads' and s.goal_target = 12 and s.created_by = v_owner and s.scope = 'week' from public.strategies s where s.id = v_s) and (select input_ref->>'ai' from public.jobs where id = v_job) = 'openai', coalesce(v_t, '-'));
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'on the five strongest new trends', (select count(*) from public.strategy_signals where strategy_id = v_s) = 5 and exists (select 1 from public.strategy_signals where strategy_id = v_s and signal_id = v_sig));

  -- ---- a hiccup is tried once more, and only once ----------------------------------------------------------------------------------
  update public.jobs set status = 'failed', error_code = 'PROVIDER_ERROR', error_message = 'Down.' where id = v_job;
  update public.strategies set status = 'failed' where id = v_s;
  select string_agg(kind, '|') into v_t from public.plan_repeat_next(v_job);
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'a hiccup is tried once more, without a failed plan left in the list', v_t = 'strategy.generate' and (select count(*) from public.strategies where org_id = v_g) = 1 and not exists (select 1 from public.strategies where id = v_s), coalesce(v_t, '-'));
  select strategy_id, plan_job_id into v_s, v_job from public.plan_repeat_runs where repeat_id = v_r;
  update public.plan_repeat_runs set sent_at = now() - interval '11 minutes' where repeat_id = v_r;
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'a job the queue lost is handed over again, once', v_n = 1 and not exists (select 1 from public.plan_repeat_next()));

  -- ---- ready: told, and waiting for a person -----------------------------------------------------------------------------------------
  update public.jobs set status = 'done', cost_credits = 7 where id = v_job;
  update public.strategies set status = 'completed' where id = v_s;
  perform public.plan_repeat_next(v_job); perform public.plan_repeat_next();
  select count(*), min(title || ' ' || link) into v_n, v_t from public.notifications where org_id = v_g and type = 'plan_ready';
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'the person is told once, and the plan waits for approval', v_n = 1 and v_t like '%ready to check /strategy/' || v_s and (select status from public.strategies where id = v_s) = 'completed' and not exists (select 1 from public.plan_runs where org_id = v_g), v_n || ' ' || coalesce(v_t, '-'));
  perform isolation_test.record('plan_repeat', 'plan_repeat_spent', 'rep_owner', 'what it really cost is counted, not the estimate', isolation_test.count_as('rep_owner', format('select public.plan_repeat_spent(%L)', v_r)) = 11);

  -- ---- nobody approved: it stops instead of piling up -----------------------------------------------------------------------------------
  update public.plan_repeats set next_start = v_day + 3 where id = v_r;
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'when the last plan was never approved it turns itself off and says why', v_n = 0 and (select status || stop_reason from public.plan_repeats where id = v_r) like 'offNobody approved%'
    and (select count(*) from public.notifications where org_id = v_g and title = 'Plans no longer make themselves') = 1);
  update public.strategies set status = 'approved', approved_at = now() where id = v_s;
  update public.plan_repeats set status = 'on', stop_reason = null where id = v_r;
  update public.plan_repeat_runs set created_at = created_at - interval '1 second' where repeat_id = v_r;

  -- ---- the monthly limit -------------------------------------------------------------------------------------------------------------------
  update public.plan_repeats set monthly_limit = 33 where id = v_r;
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'a plan that could pass the monthly limit is skipped before anything is spent', v_n = 0 and (select status from public.plan_repeats where id = v_r) = 'on' and (select next_start from public.plan_repeats where id = v_r) = v_day + 10
    and (select message from public.plan_repeat_runs where repeat_id = v_r and state = 'skipped') like '%limit of 33 credits a month: 11 used, and a plan can take up to 23%', (select message from public.plan_repeat_runs where repeat_id = v_r and state = 'skipped'));
  update public.plan_repeats set monthly_limit = 34, next_start = v_day + 3 where id = v_r;
  select string_agg(kind, '|') into v_t from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'with just enough room it is made', v_t = 'trends.scan', coalesce(v_t, '-'));

  -- ---- a failed scan does not cost the plan; turned off in between, nothing more is paid for --------------------------------------------------
  select trend_job_id into v_job from public.plan_repeat_runs where repeat_id = v_r and state = 'trends';
  update public.jobs set status = 'failed', error_code = 'PROVIDER_ERROR' where id = v_job;
  update public.organizations set ai_paused = true where id = v_g;
  select count(*) into v_n from public.plan_repeat_next(v_job);
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'while AI spending is paused it waits', v_n = 0 and exists (select 1 from public.plan_repeat_runs where repeat_id = v_r and state = 'trends'));
  update public.organizations set ai_paused = false where id = v_g;
  select string_agg(kind, '|') into v_t from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'without a fresh scan the plan is still written', v_t = 'strategy.generate', coalesce(v_t, '-'));
  select plan_job_id into v_job from public.plan_repeat_runs where repeat_id = v_r and state = 'writing';
  update public.jobs set status = 'failed', error_code = 'INSUFFICIENT_CREDITS', error_message = 'Not enough credits.' where id = v_job;
  select count(*) into v_n from public.plan_repeat_next(v_job);
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'a refusal is not tried again, and is told with its reason', v_n = 0 and (select next_start from public.plan_repeats where id = v_r) = v_day + 10 and (select count(*) from public.notifications where org_id = v_g and title like '%could not be made' and body like '%Not enough credits.%') = 1);

  update public.plan_repeat_runs set created_at = created_at - interval '1 second' where repeat_id = v_r and state <> 'failed';
  perform public.make_next_plan_now(v_g, v_brand, v_owner);
  perform isolation_test.record('plan_repeat', 'make_next_plan_now', 'postgres', 'after a failure the same plan is tried again, not the one after it', (select next_start from public.plan_repeats where id = v_r) = v_day + 3);
  update public.plan_repeats set monthly_limit = 500 where id = v_r;
  perform public.plan_repeat_next();
  select trend_job_id into v_job from public.plan_repeat_runs where repeat_id = v_r and state = 'trends';
  perform public.set_plan_repeat(v_g, v_brand, v_owner, null);
  update public.jobs set status = 'done' where id = v_job;
  select count(*) into v_n from public.plan_repeat_next(v_job);
  perform isolation_test.record('plan_repeat', 'set_plan_repeat', 'postgres', 'turned off after the scan, no plan is paid for', v_n = 0 and not exists (select 1 from public.plan_repeat_runs where repeat_id = v_r and state in ('trends', 'writing')));
  update public.plan_repeats set next_start = v_day + 1 where id = v_r;
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'turned off, nothing is started', v_n = 0 and public.make_next_plan_now(v_g, v_brand, v_owner) is null);

  -- what happened before a change of settings no longer counts
  update public.plan_repeat_runs set created_at = created_at - interval '1 second' where repeat_id = v_r;

  -- ---- now, and too few credits --------------------------------------------------------------------------------------------------------------------
  perform public.set_plan_repeat(v_g, v_brand, v_owner, v_set || jsonb_build_object('first_start', v_day + 30, 'fresh_trends', false, 'trend_credits', 0, 'monthly_limit', 500));
  perform isolation_test.record('plan_repeat', 'make_next_plan_now', 'postgres', 'another workspace cannot ask for it', (select state from isolation_test.try('postgres', format('select public.make_next_plan_now(%L, %L, %L)', isolation_test.id('org_b'), v_brand, v_owner))) = '42501');
  perform public.make_next_plan_now(v_g, v_brand, v_owner);
  select sum(amount) into v_bal from public.credit_ledger where org_id = v_g;
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'expire', -(v_bal - 17), 'iso-repeat-low');
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'with too few credits nothing starts, and it says so', v_n = 0 and exists (select 1 from public.plan_repeat_runs where repeat_id = v_r and state = 'skipped' and message like '%up to 18 credits and you have 17%')
    and (select next_start from public.plan_repeats where id = v_r) = v_day + 30);
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'grant', 100, 'iso-repeat-2');
  update public.plan_repeat_runs set created_at = created_at - interval '1 second' where repeat_id = v_r;
  perform public.set_plan_repeat(v_g, v_brand, v_owner, v_set || jsonb_build_object('first_start', v_day + 30, 'fresh_trends', false, 'trend_credits', 0, 'monthly_limit', 500));
  perform public.make_next_plan_now(v_g, v_brand, v_owner);
  select string_agg(kind, '|') into v_t from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'make_next_plan_now', 'postgres', 'asked for now, it is made long before its day, without a scan', v_t = 'strategy.generate' and (select starts_on from public.plan_repeat_runs where repeat_id = v_r and state = 'writing') = v_day + 30 and (select next_start from public.plan_repeats where id = v_r) = v_day + 37, coalesce(v_t, '-'));
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'asked about another one, it leaves this alone', not exists (select 1 from public.plan_repeat_next(null, gen_random_uuid())));
  perform isolation_test.record('plan_repeat', 'make_next_plan_now', 'postgres', 'not twice at once', public.make_next_plan_now(v_g, v_brand, v_owner) is null);

  -- ---- the person it works for leaves, and a start that went by -----------------------------------------------------------------------------------------
  update public.jobs j set status = 'done' from public.plan_repeat_runs c where c.repeat_id = v_r and c.state = 'writing' and j.id = c.plan_job_id;
  perform public.plan_repeat_next();
  update public.plan_repeats set next_start = v_day - 10, on_since = now() + interval '1 second' where id = v_r;
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'starts that went by are not made up for', v_n = 0 and (select next_start from public.plan_repeats where id = v_r) = v_day + 4);
  update public.memberships set role = 'owner' where org_id = v_g and user_id = v_mate;
  update public.memberships set role = 'editor' where org_id = v_g and user_id = v_owner;
  update public.plan_repeats set next_start = v_day + 2 where id = v_r;
  select count(*) into v_n from public.plan_repeat_next();
  perform isolation_test.record('plan_repeat', 'plan_repeat_next', 'postgres', 'when the person who turned it on is no longer an owner or admin it stops, and the owner is told', v_n = 0 and (select status from public.plan_repeats where id = v_r) = 'off'
    and exists (select 1 from public.notifications where org_id = v_g and user_id = v_mate and body like 'The person who turned this on%'));
end;
$$;

-- The assistant's journey cards work once, and a plan is made from nothing in one go -----------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_mate uuid; v_k text; v_q text; res record; v_n int; v_t text; v_job uuid; v_b uuid; v_s uuid; v_scan uuid; v_day date := current_date;
  v_chat uuid; v_question uuid; v_answer uuid; v_card uuid; v_board uuid;
  v_set jsonb := jsonb_build_object('report', true, 'trends', true, 'plan', true, 'scope', 'month', 'starts_on', v_day + 1, 'goal', 'leads', 'goal_target', 20, 'ai', 'gemini', 'trend_sources', '["Reddit"]'::jsonb);
begin
  insert into isolation_test.ids values ('jou_owner', '74000000-0000-0000-0000-000000000001'), ('jou_mate', '74000000-0000-0000-0000-000000000002');
  v_owner := isolation_test.id('jou_owner'); v_mate := isolation_test.id('jou_mate');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  select x.u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', x.e, '', now(), '{}', '{}', now(), now() from (values (v_owner, 'jou_owner@isolation.test'), (v_mate, 'jou_mate@isolation.test')) x(u, e);
  select * into res from isolation_test.try('jou_owner', $q$select public.create_organization('Org Journey','iso-org-journey')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-journey';
  select id into v_brand from public.brands where org_id = v_g limit 1;
  insert into public.memberships (org_id, user_id, role) values (v_g, v_mate, 'editor');
  insert into public.credit_ledger (org_id, kind, amount, ref) values (v_g, 'grant', 1000, 'iso-journey');

  -- ---- cards: once, by their own person ------------------------------------------------------------------------------------------
  select chat_id, question_id, answer_id into v_chat, v_question, v_answer from public.ai_chat_start(v_g, v_owner, null, null, null, 'gpt-6-luna', 'low', 'build me a month', '[]', 5, 100, 10);
  perform public.ai_chat_actions_add(v_answer, '[{"kind":"build_plan","params":{"scope":"month"},"show":{"title":"Make a plan"}},{"kind":"create_task","params":{"title":"T"},"show":{}}]');
  select id into v_card from public.ai_chat_actions where message_id = v_answer and kind = 'build_plan';
  select id into v_board from public.ai_chat_actions where message_id = v_answer and kind = 'create_task';
  select * into res from isolation_test.try('postgres', format('select * from public.ai_chat_action_claim(%L, %L)', v_card, v_owner));
  perform isolation_test.record('journey', 'ai_chat_action_claim', 'postgres', 'not before the answer is finished', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  perform public.ai_chat_finish(v_answer, 'done', 'Here.', null, '[]'::jsonb, 100, 0, 0, 20, 0, 100);
  foreach v_k in array array['jou_owner','b_owner','anon'] loop
    foreach v_q in array array[format('select * from public.ai_chat_action_claim(%L, %L)', v_card, v_owner), format('select public.ai_chat_action_settle(%L, %L, ''{}'')', v_card, v_owner), format('select public.start_plan_build(%L, %L, %L, %L)', v_g, v_brand, v_owner, v_set),
      'select * from public.plan_build_next()', format('insert into public.plan_builds (org_id, brand_id, want_report, want_trends, want_plan, starts_on, state) values (%L, %L, true, true, true, current_date, ''report'')', v_g, v_brand)] loop
      select * into res from isolation_test.try(v_k, v_q);
      perform isolation_test.record('journey', 'server only', v_k, 'browsers cannot carry a card out, or start and move a build', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || v_q));
    end loop;
  end loop;
  select * into res from isolation_test.try('postgres', format('select * from public.ai_chat_action_claim(%L, %L)', v_card, v_mate));
  perform isolation_test.record('journey', 'ai_chat_action_claim', 'postgres', 'nobody else can press it', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select * from public.ai_chat_action_claim(%L, %L)', v_board, v_owner));
  perform isolation_test.record('journey', 'ai_chat_action_claim', 'postgres', 'the board''s cards are not carried out this way', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('jou_owner', format('select public.ai_chat_action_confirm(%L)', v_card));
  perform isolation_test.record('journey', 'ai_chat_action_confirm', 'jou_owner', 'and the database button does nothing for this one', res.state is not null and (select status from public.ai_chat_actions where id = v_card) = 'pending', coalesce(res.msg, 'ACCEPTED'));
  select kind || (params->>'scope') into v_t from public.ai_chat_action_claim(v_card, v_owner);
  select * into res from isolation_test.try('postgres', format('select * from public.ai_chat_action_claim(%L, %L)', v_card, v_owner));
  perform isolation_test.record('journey', 'ai_chat_action_claim', 'postgres', 'a second press while it is being done is refused', v_t = 'build_planmonth' and res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  perform public.ai_chat_action_settle(v_card, v_owner, null);
  perform isolation_test.record('journey', 'ai_chat_action_settle', 'postgres', 'one that did not work can be pressed again', (select status from public.ai_chat_actions where id = v_card) = 'pending');
  perform public.ai_chat_action_claim(v_card, v_owner);
  perform public.ai_chat_action_settle(v_card, v_owner, '{"text":"Started."}');
  select * into res from isolation_test.try('postgres', format('select * from public.ai_chat_action_claim(%L, %L)', v_card, v_owner));
  perform isolation_test.record('journey', 'ai_chat_action_settle', 'postgres', 'one that is done stays done, with what came of it', res.state = '22023' and (select status || (result->>'text') from public.ai_chat_actions where id = v_card) = 'doneStarted.' and not public.ai_chat_action_settle(v_card, v_owner, null), coalesce(res.msg, 'ACCEPTED'));

  -- ---- report, trends, plan ----------------------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('postgres', format('select public.start_plan_build(%L, %L, %L, %L)', v_g, isolation_test.id('brand_b'), v_owner, v_set));
  perform isolation_test.record('journey', 'start_plan_build', 'postgres', 'another workspace''s brand is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  v_b := public.start_plan_build(v_g, v_brand, v_owner, v_set);
  select string_agg(kind, '|') into v_t from public.plan_build_next(null, v_b);
  perform isolation_test.record('journey', 'start_plan_build', 'postgres', 'it begins with the report, by the chosen AI', v_t = 'intelligence.generate' and (select input_ref->>'ai' from public.jobs where org_id = v_g) = 'gemini' and (select count(*) from public.jobs where org_id = v_g) = 1, coalesce(v_t, '-'));
  select * into res from isolation_test.try('postgres', format('select public.start_plan_build(%L, %L, %L, %L)', v_g, v_brand, v_owner, v_set));
  perform isolation_test.record('journey', 'start_plan_build', 'postgres', 'a second one at the same time is refused, and nothing is started', res.state = 'P0001' and (select count(*) from public.jobs where org_id = v_g) = 1, coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('journey', 'plan_builds', 'jou_mate', 'positive control: a member sees it', isolation_test.count_as('jou_mate', format('select count(*)::int from public.plan_builds where id = %L', v_b)) = 1);
  select count(*) into v_n from public.plan_build_next();
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'asking again while it runs starts nothing', v_n = 0);

  select report_job_id into v_job from public.plan_builds where id = v_b;
  update public.jobs set status = 'done' where id = v_job;
  update public.intelligence_reports set status = 'completed', full_report = 'R', search_topics = '{bread}' where org_id = v_g;
  select string_agg(kind, '|') into v_t from public.plan_build_next(v_job);
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'then the trends, for the topics of that report', v_t = 'trends.scan' and (select input_ref->'topics'->>0 from public.jobs where org_id = v_g and kind = 'trends.scan') = 'bread', coalesce(v_t, '-'));
  select trend_job_id into v_job from public.plan_builds where id = v_b;
  select id into v_scan from public.trend_runs where job_id = v_job;
  insert into public.trend_signals (org_id, brand_id, run_id, source, topic, relevance_score) values (v_g, v_brand, v_scan, 'Reddit', 'Fresh', 80);
  update public.jobs set status = 'done' where id = v_job;
  update public.organizations set ai_paused = true where id = v_g;
  select count(*) into v_n from public.plan_build_next(v_job);
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'while AI spending is paused it waits', v_n = 0 and (select state from public.plan_builds where id = v_b) = 'trends');
  update public.organizations set ai_paused = false where id = v_g;
  select string_agg(kind, '|') into v_t from public.plan_build_next();
  select strategy_id, plan_job_id into v_s, v_job from public.plan_builds where id = v_b;
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'then the plan, as asked for, on those trends', v_t = 'strategy.generate' and (select scope || goal || goal_target || (starts_on - v_day) from public.strategies where id = v_s) = 'monthleads201'
    and exists (select 1 from public.strategy_signals u join public.trend_signals s on s.id = u.signal_id where u.strategy_id = v_s and s.topic = 'Fresh'), coalesce(v_t, '-'));
  update public.jobs set status = 'done' where id = v_job;
  update public.strategies set status = 'completed' where id = v_s;
  perform public.plan_build_next(v_job); perform public.plan_build_next();
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'the person is told once, and the plan waits for them', (select state from public.plan_builds where id = v_b) = 'done' and (select status from public.strategies where id = v_s) = 'completed'
    and (select count(*) from public.notifications where org_id = v_g and user_id = v_owner and type = 'plan_ready' and link = '/strategy/' || v_s) = 1 and not exists (select 1 from public.plan_runs where org_id = v_g));

  -- ---- what is there already is not made again; a scan that failed does not cost the plan; a plan that failed is told ------------------------
  v_b := public.start_plan_build(v_g, v_brand, v_owner, v_set || '{"report": false}');
  select trend_job_id into v_job from public.plan_builds where id = v_b;
  update public.jobs set status = 'failed', error_message = 'No sources.' where id = v_job;
  select string_agg(kind, '|') into v_t from public.plan_build_next(v_job);
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'without a new report it begins with the trends, and goes on without them', v_t = 'strategy.generate' and (select report_job_id from public.plan_builds where id = v_b) is null, coalesce(v_t, '-'));
  select plan_job_id into v_job from public.plan_builds where id = v_b;
  update public.jobs set status = 'failed', error_message = 'Not enough credits.' where id = v_job;
  perform public.plan_build_next(v_job);
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'a failure is told with its reason', (select state || message from public.plan_builds where id = v_b) = 'failedNot enough credits.' and exists (select 1 from public.notifications where org_id = v_g and title = 'Your plan could not be made' and body like 'Not enough credits.%'));
  v_b := public.start_plan_build(v_g, v_brand, v_owner, v_set || '{"trends": false, "plan": false}');
  select report_job_id into v_job from public.plan_builds where id = v_b;
  update public.jobs set status = 'done' where id = v_job;
  select count(*) into v_n from public.plan_build_next(v_job);
  perform isolation_test.record('journey', 'plan_build_next', 'postgres', 'only a report when only a report was asked for', v_n = 0 and (select state from public.plan_builds where id = v_b) = 'done' and exists (select 1 from public.notifications where org_id = v_g and link = '/intelligence'));
end;
$$;

-- Other AI apps: own sign-in, own rights, never more than the person's --------------------------------------------------------
do $$
declare
  v_g uuid; v_owner uuid; v_mate uuid; v_view uuid; v_c uuid; v_c2 uuid; v_s uuid; v_k text; v_q text; res record; r record; v_n int; v_sess uuid := '75000000-0000-0000-0000-00000000aaaa'; v_ok boolean;
  h text[] := array(select encode(sha256(('key' || n)::bytea), 'hex') from generate_series(1, 20) n);
begin
  insert into isolation_test.ids values ('app_owner', '75000000-0000-0000-0000-000000000001'), ('app_mate', '75000000-0000-0000-0000-000000000002'), ('app_view', '75000000-0000-0000-0000-000000000003');
  v_owner := isolation_test.id('app_owner'); v_mate := isolation_test.id('app_mate'); v_view := isolation_test.id('app_view');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  select x.u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', x.e, '', now(), '{}', '{}', now(), now() from (values (v_owner, 'app_owner@isolation.test'), (v_mate, 'app_mate@isolation.test'), (v_view, 'app_view@isolation.test')) x(u, e);
  select * into res from isolation_test.try('app_owner', $q$select public.create_organization('Org Apps','iso-org-apps')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-apps';
  insert into public.memberships (org_id, user_id, role) values (v_g, v_mate, 'editor'), (v_g, v_view, 'viewer');

  -- ---- only the server -----------------------------------------------------------------------------------------------------------
  foreach v_q in array array[
    format('select public.ai_app_connect(%L, %L, ''c'', ''n'', ''h'', ''act'', false, ''UTC'', %L, ''x'', ''y'')', v_g, v_mate, h[1]), format('select public.ai_app_exchange(%L, ''c'', ''y'', ''x'', %L, %L)', h[1], h[2], h[3]),
    format('select public.ai_app_renew(%L, ''c'', %L, %L)', h[1], h[2], h[3]), format('select * from public.ai_app_open(%L)', h[1]), format('select public.ai_app_give_back(%L)', h[1]), 'select public.ai_app_session_save(gen_random_uuid(), ''s'', gen_random_uuid())',
    'select public.ai_app_step_add(gen_random_uuid(), ''save_business'', ''{}'', ''{}'')', 'select public.ai_app_step_take(gen_random_uuid(), gen_random_uuid())', 'select * from public.ai_app_tokens',
    format('insert into public.ai_app_connections (org_id, user_id, client_id, app_name, app_host, rights) values (%L, %L, ''c'', ''n'', ''h'', ''act'')', v_g, v_mate), 'select client_id from public.ai_app_connections', 'select session_secret_id from public.ai_app_connections',
    'update public.ai_app_connections set rights = ''act'''] loop
    foreach v_k in array array['app_owner', 'app_mate'] loop
      select * into res from isolation_test.try(v_k, v_q);
      perform isolation_test.record('ai_apps', 'server only', v_k, 'browsers cannot make, read or use keys', res.state = '42501', coalesce(res.msg, 'ACCEPTED: ' || v_q));
    end loop;
  end loop;

  -- ---- connecting ----------------------------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('postgres', format('select public.ai_app_connect(%L, %L, ''c'', ''n'', ''h'', ''look'', false, ''UTC'', %L, ''x'', ''y'')', v_g, isolation_test.id('b_owner'), h[1]));
  perform isolation_test.record('ai_apps', 'ai_app_connect', 'postgres', 'not for a workspace the person is not in', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.ai_app_connect(%L, %L, ''c'', ''n'', ''h'', ''prepare'', false, ''UTC'', %L, ''x'', ''y'')', v_g, v_view, h[1]));
  perform isolation_test.record('ai_apps', 'ai_app_connect', 'postgres', 'a viewer can only give the right to look', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  v_c := public.ai_app_connect(v_g, v_mate, 'https://claude.test/app', 'Claude', 'claude.test', 'act', false, 'Asia/Kolkata', h[1], 'chal', 'https://claude.test/back');
  perform isolation_test.record('ai_apps', 'ai_app_exchange', 'postgres', 'a code needs the same app, address and secret',
    not public.ai_app_exchange(h[1], 'https://other.test/app', 'https://claude.test/back', 'chal', h[2], h[3]) and not public.ai_app_exchange(h[1], 'https://claude.test/app', 'https://evil.test/back', 'chal', h[2], h[3])
    and not public.ai_app_exchange(h[1], 'https://claude.test/app', 'https://claude.test/back', 'wrong', h[2], h[3]) and not exists (select 1 from public.ai_app_tokens where connection_id = v_c and kind <> 'code'));
  perform isolation_test.record('ai_apps', 'ai_app_open', 'postgres', 'a code is not a key', not exists (select 1 from public.ai_app_open(h[1])));
  v_ok := public.ai_app_exchange(h[1], 'https://claude.test/app', 'https://claude.test/back', 'chal', h[2], h[3]);
  select * into r from public.ai_app_open(h[2]);
  perform isolation_test.record('ai_apps', 'ai_app_open', 'postgres', 'positive control: the key opens this connection, for this person and workspace', v_ok and r.connection_id = v_c and r.org_id = v_g and r.user_id = v_mate and r.rights = 'act' and r.time_zone = 'Asia/Kolkata' and r.session is null);
  perform isolation_test.record('ai_apps', 'ai_app_open', 'postgres', 'the renewal key does not open anything', not exists (select 1 from public.ai_app_open(h[3])));
  perform isolation_test.record('ai_apps', 'ai_app_tokens', 'postgres', 'keys are kept as hashes', not exists (select 1 from public.ai_app_tokens where hash !~ '^[0-9a-f]{64}$'));

  -- ---- who sees it ---------------------------------------------------------------------------------------------------------------
  perform isolation_test.record('ai_apps', 'ai_app_connections', 'app_owner', 'the owner sees what a teammate connected', isolation_test.count_as('app_owner', format('select count(*)::int from public.ai_app_connections where id = %L', v_c)) = 1);
  perform isolation_test.record('ai_apps', 'ai_app_connections', 'app_view', 'another teammate does not', isolation_test.count_as('app_view', format('select count(*)::int from public.ai_app_connections where id = %L', v_c)) = 0);

  -- ---- the stored sign-in --------------------------------------------------------------------------------------------------------
  insert into auth.sessions (id, user_id, created_at, updated_at) values (v_sess, v_mate, now(), now());
  perform public.ai_app_session_save(v_c, 'secret-sign-in', v_sess);
  select * into r from public.ai_app_open(h[2]);
  perform isolation_test.record('ai_apps', 'ai_app_session_save', 'postgres', 'the sign-in is kept encrypted and only the server gets it', r.session = 'secret-sign-in' and not exists (select 1 from vault.secrets where secret like '%secret-sign-in%'));

  -- ---- steps ---------------------------------------------------------------------------------------------------------------------
  v_s := public.ai_app_step_add(v_c, 'save_business', '{"a":1}', '{"title":"Save"}');
  perform isolation_test.record('ai_apps', 'ai_app_step_add', 'app_mate', 'the person sees the step, in their own workspace', isolation_test.count_as('app_mate', format('select count(*)::int from public.ai_chat_actions where id = %L and org_id = %L and app_name = ''Claude''', v_s, v_g)) = 1);
  perform isolation_test.record('ai_apps', 'ai_app_step_add', 'app_owner', 'nobody else does, not even the owner', isolation_test.count_as('app_owner', format('select count(*)::int from public.ai_chat_actions where id = %L', v_s)) = 0);
  select * into res from isolation_test.try('postgres', format('select public.ai_chat_action_claim(%L, %L)', v_s, v_owner));
  perform isolation_test.record('ai_apps', 'ai_chat_action_claim', 'postgres', 'and nobody else can press it', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('ai_apps', 'ai_app_step_take', 'postgres', 'positive control: with the right to act the app may do an ordinary step', public.ai_app_step_take(v_c, v_s) = 'save_business');
  select count(*) into v_n from public.ai_chat_action_claim(v_s, v_mate); perform public.ai_chat_action_settle(v_s, v_mate, '{"text":"Saved."}');
  select * into res from isolation_test.try('postgres', format('select public.ai_app_step_take(%L, %L)', v_c, v_s));
  perform isolation_test.record('ai_apps', 'ai_app_step_take', 'postgres', 'once', v_n = 1 and res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  foreach v_q in array array['schedule_posts|{}', 'repeat_plans|{}', 'make_posts|{"approve":true}', 'make_posts|{}'] loop
    v_s := public.ai_app_step_add(v_c, split_part(v_q, '|', 1), split_part(v_q, '|', 2)::jsonb, '{"title":"T"}');
    select * into res from isolation_test.try('postgres', format('select public.ai_app_step_take(%L, %L)', v_c, v_s));
    perform isolation_test.record('ai_apps', 'ai_app_step_take', 'postgres', 'going public, repeating and approving a plan always need the button: ' || v_q, res.state = '42501' and res.msg like '%NEEDS_BUTTON%', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select count(*) into v_n from public.ai_chat_action_claim(v_s, v_mate);
  perform isolation_test.record('ai_apps', 'ai_chat_action_claim', 'postgres', 'positive control: the person can press that button', v_n = 1);
  v_s := public.ai_app_step_add(v_c, 'build_plan', '{}', '{"title":"T"}'); update public.ai_chat_actions set created_at = now() - interval '2 hours' where id = v_s;
  select * into res from isolation_test.try('postgres', format('select public.ai_app_step_take(%L, %L)', v_c, v_s));
  perform isolation_test.record('ai_apps', 'ai_app_step_take', 'postgres', 'an old step is not carried out by the app', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  v_s := public.ai_app_step_add(v_c, 'create_task', '{"title":"From Claude"}', '{"title":"T"}');
  select * into res from isolation_test.try('app_mate', format('select public.ai_chat_action_confirm(%L)', v_s));
  perform isolation_test.record('ai_apps', 'ai_chat_action_confirm', 'app_mate', 'a board step works with the person''s own rights', res.state is null and exists (select 1 from public.tickets where org_id = v_g and title = 'From Claude' and reporter_id = v_mate), coalesce(res.msg, '-'));
  v_c2 := public.ai_app_connect(v_g, v_mate, 'https://other.test/app', 'Other', 'other.test', 'prepare', false, 'UTC', h[4], 'chal', 'https://other.test/back'); v_ok := public.ai_app_exchange(h[4], 'https://other.test/app', 'https://other.test/back', 'chal', h[5], h[6]);
  v_s := public.ai_app_step_add(v_c, 'save_business', '{}', '{"title":"T"}');
  select * into res from isolation_test.try('postgres', format('select public.ai_app_step_take(%L, %L)', v_c2, v_s));
  perform isolation_test.record('ai_apps', 'ai_app_step_take', 'postgres', 'an app cannot carry out another app''s step', res.state = 'P0002', coalesce(res.msg, 'ACCEPTED'));
  v_s := public.ai_app_step_add(v_c2, 'save_business', '{}', '{"title":"T"}');
  select * into res from isolation_test.try('postgres', format('select public.ai_app_step_take(%L, %L)', v_c2, v_s));
  perform isolation_test.record('ai_apps', 'ai_app_step_take', 'postgres', 'with the right to prepare the button is always needed', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  insert into public.ai_chat_actions (org_id, user_id, kind, params, show, connection_id, app_name, by_app, status, decided_at) select v_g, v_mate, 'save_business', '{}', '{}', v_c, 'Claude', true, 'done', now() from generate_series(1, 30);
  v_s := public.ai_app_step_add(v_c, 'save_business', '{}', '{"title":"T"}');
  select * into res from isolation_test.try('postgres', format('select public.ai_app_step_take(%L, %L)', v_c, v_s));
  perform isolation_test.record('ai_apps', 'ai_app_step_take', 'postgres', 'at most 30 in a day', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  insert into public.ai_chat_actions (org_id, user_id, kind, params, show, connection_id, app_name) select v_g, v_mate, 'save_business', '{}', '{}', v_c, 'Claude' from generate_series(1, 100);
  select * into res from isolation_test.try('postgres', format('select public.ai_app_step_add(%L, ''save_business'', ''{}'', ''{}'')', v_c));
  perform isolation_test.record('ai_apps', 'ai_app_step_add', 'postgres', 'and at most 100 prepared', res.state = '22023', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('insert into public.ai_chat_actions (org_id, user_id, kind, params, show) values (%L, %L, ''save_business'', ''{}'', ''{}'')', v_g, v_mate));
  perform isolation_test.record('ai_apps', 'ai_chat_actions', 'postgres', 'a card always says where it came from', res.state = '23514', coalesce(res.msg, 'ACCEPTED'));

  -- ---- renewing ------------------------------------------------------------------------------------------------------------------
  perform isolation_test.record('ai_apps', 'ai_app_renew', 'postgres', 'not by another app, and not with the wrong kind of key', not public.ai_app_renew(h[3], 'https://other.test/app', h[7], h[8]) and not public.ai_app_renew(h[2], 'https://claude.test/app', h[7], h[8]));
  v_ok := public.ai_app_renew(h[3], 'https://claude.test/app', h[7], h[8]);
  perform isolation_test.record('ai_apps', 'ai_app_renew', 'postgres', 'positive control: a new pair, and once more within a minute for a lost answer', v_ok and exists (select 1 from public.ai_app_open(h[7])) and public.ai_app_renew(h[3], 'https://claude.test/app', h[9], h[10]));
  update public.ai_app_tokens set expires_at = now() - interval '1 second' where hash = h[7];
  perform isolation_test.record('ai_apps', 'ai_app_open', 'postgres', 'a key that ran out opens nothing', not exists (select 1 from public.ai_app_open(h[7])));

  -- ---- taking it away --------------------------------------------------------------------------------------------------------------
  select * into res from isolation_test.try('app_mate', format('select public.ai_apps_allow(%L, false)', v_g));
  perform isolation_test.record('ai_apps', 'ai_apps_allow', 'app_mate', 'only the owner and admins have the switch', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('app_owner', format('select public.ai_apps_allow(%L, false)', v_g));
  select * into r from isolation_test.try('postgres', format('select public.ai_app_connect(%L, %L, ''c'', ''n'', ''h'', ''look'', false, ''UTC'', %L, ''x'', ''y'')', v_g, v_owner, h[11]));
  perform isolation_test.record('ai_apps', 'ai_apps_allow', 'app_owner', 'switched off, no key works and nothing new is connected', res.state is null and not exists (select 1 from public.ai_app_open(h[9])) and r.state = '42501', coalesce(r.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('app_owner', format('select public.ai_apps_allow(%L, true)', v_g));
  update public.memberships set role = 'viewer' where org_id = v_g and user_id = v_mate; select * into r from public.ai_app_open(h[9]);
  perform isolation_test.record('ai_apps', 'ai_app_open', 'postgres', 'someone made a viewer can only look, whatever the app was given', r.rights = 'look');
  update public.memberships set status = 'suspended' where org_id = v_g and user_id = v_mate;
  perform isolation_test.record('ai_apps', 'ai_app_open', 'postgres', 'someone suspended has no app either', not exists (select 1 from public.ai_app_open(h[9])));
  update public.memberships set status = 'active', role = 'editor' where org_id = v_g and user_id = v_mate;
  select * into res from isolation_test.try('app_view', format('select public.ai_app_remove(%L)', v_c));
  perform isolation_test.record('ai_apps', 'ai_app_remove', 'app_view', 'a teammate cannot remove it', exists (select 1 from public.ai_app_connections where id = v_c), coalesce(res.msg, 'nothing removed'));
  update public.ai_app_tokens set used_at = now() - interval '5 minutes' where hash = h[3];
  v_ok := public.ai_app_renew(h[3], 'https://claude.test/app', h[12], h[13]);
  perform isolation_test.record('ai_apps', 'ai_app_renew', 'postgres', 'an old renewal key used again ends the connection, its keys and its sign-in', not v_ok and not exists (select 1 from public.ai_app_connections where id = v_c) and not exists (select 1 from public.ai_app_tokens where connection_id = v_c)
    and not exists (select 1 from auth.sessions where id = v_sess) and not exists (select 1 from vault.secrets where name = 'ai_app:' || v_c));
  perform isolation_test.record('ai_apps', 'ai_chat_actions', 'postgres', 'what it did stays on record', exists (select 1 from public.ai_chat_actions where org_id = v_g and app_name = 'Claude' and connection_id is null));
  select * into res from isolation_test.try('app_owner', format('select public.ai_app_remove(%L)', v_c2));
  perform isolation_test.record('ai_apps', 'ai_app_remove', 'app_owner', 'the owner can remove a teammate''s', res.state is null and not exists (select 1 from public.ai_app_connections where id = v_c2), coalesce(res.msg, ''));
  v_c := public.ai_app_connect(v_g, v_mate, 'https://claude.test/app', 'Claude', 'claude.test', 'look', false, 'UTC', h[14], 'chal', 'https://claude.test/back'); v_ok := public.ai_app_exchange(h[14], 'https://claude.test/app', 'https://claude.test/back', 'chal', h[15], h[16]);
  select * into res from isolation_test.try('postgres', format('select public.ai_app_step_add(%L, ''save_business'', ''{}'', ''{}'')', v_c));
  perform isolation_test.record('ai_apps', 'ai_app_step_add', 'postgres', 'with the right to look nothing is prepared', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  v_ok := v_ok and not public.ai_app_exchange(h[14], 'https://claude.test/app', 'https://claude.test/back', 'chal', h[17], h[18]);
  perform isolation_test.record('ai_apps', 'ai_app_exchange', 'postgres', 'a code shown twice ends the connection', v_ok and not exists (select 1 from public.ai_app_connections where id = v_c));
  v_c := public.ai_app_connect(v_g, v_mate, 'c', 'Mine', 'h', 'look', false, 'UTC', h[19], 'x', 'y'); v_c2 := public.ai_app_connect(v_g, v_owner, 'c', 'Theirs', 'h', 'look', false, 'UTC', h[20], 'x', 'y');
  v_ok := public.ai_app_exchange(h[19], 'c', 'y', 'x', h[17], h[18]); perform public.ai_app_give_back(h[20]); v_n := (select count(*) from public.ai_app_connections where id in (v_c, v_c2)); perform public.ai_app_give_back(h[17]);
  perform isolation_test.record('ai_apps', 'ai_app_give_back', 'postgres', 'an app can give its key back, which ends its connection; a code cannot do that', v_ok and v_n = 2 and not exists (select 1 from public.ai_app_connections where id = v_c));
  v_c := public.ai_app_connect(v_g, v_mate, 'c', 'Mine', 'h', 'look', false, 'UTC', encode(sha256('last'), 'hex'), 'x', 'y');
  select * into res from isolation_test.try('app_mate', 'select public.ai_apps_remove_mine()');
  perform isolation_test.record('ai_apps', 'ai_apps_remove_mine', 'app_mate', 'after a password change all of one''s own go, and nobody else''s', not exists (select 1 from public.ai_app_connections where id = v_c) and exists (select 1 from public.ai_app_connections where id = v_c2), coalesce(res.msg, ''));
end;
$$;

set constraints all immediate;

-- ==============================================================================
-- REPORT
-- Changing a finished post by saying what should change -------------------------------------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_k text; v_q text; res record; v_job uuid; v_s uuid; v_c uuid; v_t text;
  v_sql text := 'select public.start_post_change(%L, %L, %L, %L, %L, %s)';
begin
  insert into isolation_test.ids values ('ch_owner', '71000000-0000-0000-0000-000000000079');
  v_owner := isolation_test.id('ch_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ch_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('ch_owner', $q$select public.create_organization('Org Change','iso-org-change')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-change';
  select id into v_brand from public.brands where org_id = v_g limit 1;
  insert into public.studio_jobs (org_id, brand_id, status, topic, platform, aspect_ratio, style_id, model, image_prompt, outputs)
  values (v_g, v_brand, 'done', 'Change me', 'instagram', '4:5', 'editorial-photo', 'gpt-image-2.6-flare', 'A loaf of bread on a table.', '[{"path":"a","raw_path":"a","thumb_path":"a"}]') returning id into v_s;
  insert into public.carousel_jobs (org_id, brand_id, status, topic, platform, outline)
  values (v_g, v_brand, 'done', 'Slides', 'linkedin', '[{"type":"cover"},{"type":"step"},{"type":"cta"}]') returning id into v_c;

  -- ---- only the server starts one ------------------------------------------------------------------------------------------
  foreach v_k in array array['ch_owner','b_owner','anon'] loop
    select * into res from isolation_test.try(v_k, format(v_sql, 'studio.revise', v_g, v_owner, v_s, 'Shorter', 'null'));
    perform isolation_test.record('change', 'server only', v_k, 'browsers cannot start a change', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try(v_k, format('update public.studio_jobs set history = ''[]'' where id = %L', v_s));
    perform isolation_test.record('change', 'studio_jobs', v_k, 'nor rewrite the earlier words', res.state = '42501' or coalesce(res.rows_affected, 0) = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  end loop;

  -- ---- what is refused -----------------------------------------------------------------------------------------------------
  foreach v_q in array array[
    format(v_sql, 'studio.brief', v_g, v_owner, v_s, 'x', 'null'),
    format(v_sql, 'studio.revise', isolation_test.id('org_b'), v_owner, v_s, 'x', 'null'),
    format(v_sql, 'carousel.revise', isolation_test.id('org_b'), v_owner, v_c, 'x', 'null'),
    format(v_sql, 'studio.revise', v_g, v_owner, v_s, '  ', 'null'),
    format(v_sql, 'studio.generate', v_g, v_owner, v_s, 'x', 'null'),
    format(v_sql, 'studio.generate', v_g, v_owner, v_s, 'x', '1'),
    format(v_sql, 'studio.generate', v_g, v_owner, v_s, 'x', '-1')] loop
    select * into res from isolation_test.try('postgres', v_q);
    perform isolation_test.record('change', 'start_post_change', 'postgres', 'refused: ' || left(split_part(v_q, 'start_post_change', 2), 60), res.state = 'P0001', coalesce(res.state || ' ' || res.msg, 'ACCEPTED'));
  end loop;
  perform isolation_test.record('change', 'start_post_change', 'postgres', 'nothing refused leaves a job or moves the post', not exists (select 1 from public.jobs where org_id = v_g) and (select status from public.studio_jobs where id = v_s) = 'done');

  -- ---- one change at a time, and the job carries only ids and what was asked ----------------------------------------------------
  v_job := public.start_post_change('studio.revise', v_g, v_owner, v_s, 'Shorter');
  perform isolation_test.record('change', 'start_post_change', 'postgres', 'one job for the words', (select kind || status from public.jobs where id = v_job) = 'studio.revisequeued'
    and (select input_ref from public.jobs where id = v_job) = jsonb_build_object('studio_job_id', v_s, 'change', jsonb_build_object('note', 'Shorter', 'was', 'done'))
    and (select status from public.studio_jobs where id = v_s and job_id = v_job) = 'drafting');
  select * into res from isolation_test.try('postgres', format(v_sql, 'studio.generate', v_g, v_owner, v_s, 'Brighter', '0'));
  perform isolation_test.record('change', 'start_post_change', 'postgres', 'a second change while one runs pays for nothing', res.state = 'P0001' and (select count(*) from public.jobs where org_id = v_g) = 1, coalesce(res.msg, 'ACCEPTED'));

  -- ---- a worker that dies leaves the post as it was -----------------------------------------------------------------------------
  update public.jobs set status = 'running', heartbeat_at = now() - interval '30 minutes' where id = v_job;
  perform public.rescue_stuck_jobs();
  perform isolation_test.record('change', 'rescue_stuck_jobs', 'postgres', 'the words stay and the reason is said', (select status || error_message from public.studio_jobs where id = v_s) like 'done%try again%', (select status from public.studio_jobs where id = v_s));
  v_job := public.start_post_change('studio.generate', v_g, v_owner, v_s, 'Brighter', 0);
  perform isolation_test.record('change', 'start_post_change', 'postgres', 'one job for the picture, from the one chosen', (select input_ref->'change'->>'from' from public.jobs where id = v_job) = '0' and (select status from public.studio_jobs where id = v_s) = 'generating');
  update public.jobs set status = 'running', heartbeat_at = now() - interval '30 minutes' where id = v_job;
  perform public.rescue_stuck_jobs();
  perform isolation_test.record('change', 'rescue_stuck_jobs', 'postgres', 'the pictures stay too', (select status from public.studio_jobs where id = v_s) = 'done' and (select jsonb_array_length(outputs) from public.studio_jobs where id = v_s) = 1);

  v_job := public.start_post_change('carousel.revise', v_g, v_owner, v_c, 'Warmer');
  perform isolation_test.record('change', 'start_post_change', 'postgres', 'slides are claimed the same way', (select status from public.carousel_jobs where id = v_c and job_id = v_job) = 'drafting');
  update public.jobs set status = 'running', heartbeat_at = now() - interval '30 minutes' where id = v_job;
  perform public.rescue_stuck_jobs();
  perform isolation_test.record('change', 'rescue_stuck_jobs', 'postgres', 'and stay as they were', (select status from public.carousel_jobs where id = v_c) = 'done');

  update public.organizations set status = 'suspended' where id = v_g;
  select * into res from isolation_test.try('postgres', format(v_sql, 'studio.revise', v_g, v_owner, v_s, 'x', 'null'));
  perform isolation_test.record('change', 'start_post_change', 'postgres', 'a suspended workspace changes nothing', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.organizations set status = 'active' where id = v_g;
end;
$$;

-- Videos from the Create screen: filmed scenes wait for a yes, moving slides are made straight away ---------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_q text; res record; r record; v_t text; v_job uuid; v_d uuid; v_d2 uuid; v_row uuid; v_n int;
  v_ask jsonb := '{"ask":"A video about our Sunday","platforms":["youtube","instagram"],"formats":["video","motion"]}';
  v_ideas jsonb := '[{"format":"video","videoType":"macro-detail","title":"Sunday crumbs"},{"format":"motion","title":"Three Sunday reasons","slides":4},{"format":"video","title":"The oven"}]';
  v_set jsonb := '{"aspect_ratio":"9:16","scenes":3,"seconds":4,"voiceover":true,"music":false,"estimate_usd":0.86,"also":[{"platform":"instagram"}]}';
  v_ideas_sql text := 'select * from public.start_create_ideas(%L, %L, %L, %L::jsonb)';
begin
  insert into isolation_test.ids values ('vd_owner', '71000000-0000-0000-0000-000000000080');
  v_owner := isolation_test.id('vd_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'vd_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('vd_owner', $q$select public.create_organization('Org Video','iso-org-video')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-video';
  select id into v_brand from public.brands where org_id = v_g limit 1;

  -- ---- what is refused -------------------------------------------------------------------------------------------------------
  foreach v_q in array array[
    format(v_ideas_sql, v_g, v_brand, v_owner, v_ask || '{"formats":["picture","slides"]}'),
    format(v_ideas_sql, v_g, v_brand, v_owner, v_ask || '{"formats":["video","picture"]}'),
    format(v_ideas_sql, v_g, v_brand, v_owner, v_ask || '{"platforms":["tiktok"]}'),
    format(v_ideas_sql, v_g, isolation_test.id('brand_b'), v_owner, v_ask)] loop
    select * into res from isolation_test.try('postgres', v_q);
    perform isolation_test.record('create_video', 'start_create_ideas', 'postgres', 'refused: ' || left(split_part(v_q, '"formats"', 2), 40), res.state = 'P0001', coalesce(res.state || ' ' || res.msg, 'ACCEPTED'));
  end loop;

  -- ---- filmed scenes: only the scenes are written, and nothing is filmed by itself ------------------------------------------
  select row_id into v_d from public.start_create_ideas(v_g, v_brand, v_owner, v_ask);
  update public.create_drafts set status = 'ready', ideas = v_ideas where id = v_d;
  update public.jobs set status = 'done' where org_id = v_g;
  perform public.start_create_post(v_g, v_owner, v_d, 0, v_set);
  select * into r from public.video_jobs where org_id = v_g;
  perform isolation_test.record('create_video', 'start_create_post', 'postgres', 'one scenes job, with the chosen kind, shape and voice',
    r.status = 'drafting' and r.mode = 'clips' and r.video_type = 'macro-detail' and r.aspect_ratio = '9:16' and r.voiceover and r.platform = 'youtube'
    and (select input_ref->>'shot_count' || (input_ref->>'seconds') from public.jobs where id = r.job_id) = '34'
    and (select video_job_id from public.create_drafts where id = v_d) = r.id, r.status || ' ' || r.video_type);
  update public.video_jobs set status = 'draft_ready', shots = '[{"idx":0,"seconds":4,"status":"pending"}]' where id = r.id;
  update public.jobs set status = 'done' where id = r.job_id;
  select count(*) into v_n from public.create_next(r.job_id);
  perform isolation_test.record('create_video', 'create_next', 'postgres', 'with the scenes written it stops: nothing is filmed', v_n = 0
    and (select status from public.create_drafts where id = v_d) = 'done' and not exists (select 1 from public.jobs where org_id = v_g and kind = 'video.generate'), (select status from public.create_drafts where id = v_d));
  perform isolation_test.record('create_video', 'video_jobs', 'b_owner', 'a stranger sees neither the video nor the draft', isolation_test.count_as('b_owner', format('select count(*)::int from public.video_jobs where org_id = %L', v_g)) in (0, -1));

  -- ---- moving slides: slides, then the video, with the words --------------------------------------------------------------------
  select * into r from public.start_create_post(v_g, v_owner, v_d, 1, '{"slide_count":4,"voiceover":false,"music":false}');
  v_d2 := r.row_id;
  select carousel_job_id into v_row from public.create_drafts where id = v_d2;
  perform isolation_test.record('create_video', 'start_create_post', 'postgres', 'moving slides begin as slides, in a post of their own', v_d2 <> v_d and r.kind = 'carousel.outline' and v_row is not null, coalesce(r.kind, '-'));
  update public.carousel_jobs set status = 'draft_ready', outline = '[{"type":"cover"},{"type":"step"},{"type":"cta"}]', copy = '{"body":"Come on Sunday","hashtags":["#a"]}' where id = v_row;
  update public.jobs set status = 'done' where id = r.job_id;
  select string_agg(kind, '|') into v_t from public.create_next(r.job_id);
  perform isolation_test.record('create_video', 'create_next', 'postgres', 'then the video is made from them', v_t = 'video.motion'
    and (select status || (copy->>'body') || voiceover::text from public.video_jobs where carousel_job_id = v_row) = 'generatingCome on Sundayfalse', coalesce(v_t, '-'));
  select job_id into v_job from public.create_drafts where id = v_d2;
  update public.video_jobs set status = 'done', outputs = '{"video_path":"x"}' where carousel_job_id = v_row;
  update public.jobs set status = 'done' where id = v_job;
  perform public.create_next(v_job);
  perform isolation_test.record('create_video', 'create_next', 'postgres', 'and the draft is finished', (select status from public.create_drafts where id = v_d2) = 'done');

  -- ---- a failure says why ------------------------------------------------------------------------------------------------------------
  update public.jobs set status = 'done' where org_id = v_g;
  select * into r from public.start_create_post(v_g, v_owner, v_d, 2, v_set);
  update public.video_jobs set status = 'failed', error_message = 'The scenes could not be written.' where job_id = r.job_id;
  update public.jobs set status = 'failed', error_code = 'VALIDATION_ERROR' where id = r.job_id;
  perform public.create_next(r.job_id);
  perform isolation_test.record('create_video', 'create_next', 'postgres', 'scenes that fail are told with their reason', (select status || error_message from public.create_drafts where id = r.row_id) = 'failedThe scenes could not be written.', (select status from public.create_drafts where id = r.row_id));
end;
$$;

-- What Growth OS remembers about a brand --------------------------------------------------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_k text; res record; v_id uuid; v_n int;
begin
  insert into isolation_test.ids values ('ml_owner', '71000000-0000-0000-0000-000000000081');
  v_owner := isolation_test.id('ml_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ml_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('ml_owner', $q$select public.create_organization('Org Memory','iso-org-memory')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-memory';
  select id into v_brand from public.brands where org_id = v_g limit 1;

  foreach v_k in array array['ml_owner','b_owner','anon'] loop
    select * into res from isolation_test.try(v_k, format('select public.remember_lesson(%L, %L, ''Keep it short'', ''added'')', v_g, v_brand));
    perform isolation_test.record('memory', 'server only', v_k, 'browsers cannot teach it directly', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
    select * into res from isolation_test.try(v_k, format('insert into public.brand_lessons (org_id, brand_id, lesson, source) values (%L, %L, ''Sneaked in'', ''added'')', v_g, v_brand));
    perform isolation_test.record('memory', 'brand_lessons', v_k, 'nor write the table', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('postgres', format('select public.remember_lesson(%L, %L, ''Keep it short'', ''change'')', v_g, isolation_test.id('brand_b')));
  perform isolation_test.record('memory', 'remember_lesson', 'postgres', 'another workspace''s brand is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));

  v_id := public.remember_lesson(v_g, v_brand, '  Keep   captions short. ', 'change', v_owner);
  perform public.remember_lesson(v_g, v_brand, 'keep captions short', 'idea');
  perform isolation_test.record('memory', 'remember_lesson', 'postgres', 'the same one is kept once, tidied', (select count(*) from public.brand_lessons where org_id = v_g) = 1 and (select lesson || source from public.brand_lessons where id = v_id) = 'Keep captions shortchange', (select string_agg(lesson, ',') from public.brand_lessons where org_id = v_g));
  perform isolation_test.record('memory', 'remember_lesson', 'postgres', 'a figure, price, link or handle from the AI is not a taste',
    public.remember_lesson(v_g, v_brand, 'The loaf costs 7 dollars', 'change') is null and public.remember_lesson(v_g, v_brand, 'Mention @nina', 'change') is null
    and public.remember_lesson(v_g, v_brand, 'Link to www.nina.example', 'review') is null and public.remember_lesson(v_g, v_brand, 'सिर्फ ५ शब्द', 'idea') is null
    and public.remember_lesson(v_g, v_brand, 'ok', 'change') is null);
  perform isolation_test.record('memory', 'remember_lesson', 'postgres', 'a person may type a figure', public.remember_lesson(v_g, v_brand, 'Always say we open at 8', 'added', v_owner) is not null);
  for v_n in 1..20 loop
    perform public.remember_lesson(v_g, v_brand, 'Taste number ' || chr(96 + v_n), 'change');
  end loop;
  perform isolation_test.record('memory', 'remember_lesson', 'postgres', 'only the newest fifteen noticed ones are kept, and typed ones stay', (select count(*) filter (where source <> 'added') from public.brand_lessons where brand_id = v_brand) = 15 and (select count(*) filter (where source = 'added') from public.brand_lessons where brand_id = v_brand) = 1);
  for v_n in 1..9 loop
    perform public.remember_lesson(v_g, v_brand, 'Own rule ' || chr(96 + v_n), 'added');
  end loop;
  select * into res from isolation_test.try('postgres', format('select public.remember_lesson(%L, %L, ''One too many'', ''added'')', v_g, v_brand));
  perform isolation_test.record('memory', 'remember_lesson', 'postgres', 'ten typed ones at most', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  perform isolation_test.record('memory', 'brand_lessons', 'ml_owner', 'positive control: a member sees them', isolation_test.count_as('ml_owner', format('select count(*)::int from public.brand_lessons where org_id = %L', v_g)) = 25);
  perform isolation_test.record('memory', 'brand_lessons', 'b_owner', 'a stranger sees none', isolation_test.count_as('b_owner', format('select count(*)::int from public.brand_lessons where org_id = %L', v_g)) in (0, -1));
end;
$$;

-- Stopping what is being made ----------------------------------------------------------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_k text; res record; r record; v_d uuid; v_job uuid; v_v uuid; v_t text;
  v_ask jsonb := '{"ask":"A video about bread","platforms":["instagram"],"formats":["video","motion"]}';
  v_ideas jsonb := '[{"format":"motion","title":"Bread","slides":4},{"format":"video","title":"Oven"},{"format":"motion","title":"Rye","slides":3}]';
begin
  insert into isolation_test.ids values ('sp_owner', '71000000-0000-0000-0000-000000000082');
  v_owner := isolation_test.id('sp_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sp_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('sp_owner', $q$select public.create_organization('Org Stop','iso-org-stop')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-stop';
  select id into v_brand from public.brands where org_id = v_g limit 1;
  select row_id into v_d from public.start_create_ideas(v_g, v_brand, v_owner, v_ask);

  foreach v_k in array array['sp_owner','b_owner','anon'] loop
    select * into res from isolation_test.try(v_k, format('select public.stop_work(%L, %L)', v_g, v_d));
    perform isolation_test.record('stop', 'server only', v_k, 'browsers cannot stop it directly', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('postgres', format('select public.stop_work(%L, %L)', isolation_test.id('org_b'), v_d));
  perform isolation_test.record('stop', 'stop_work', 'postgres', 'another workspace cannot stop it', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));

  -- not started yet: cancelled at once
  select job_id into v_job from public.create_drafts where id = v_d;
  select public.stop_work(v_g, v_d) into v_t;
  perform isolation_test.record('stop', 'stop_work', 'postgres', 'a job that has not started is cancelled', v_t = 'stopped' and (select status from public.jobs where id = v_job) = 'canceled' and (select status from public.create_drafts where id = v_d) = 'failed', v_t);

  -- running: asked to stop, and no next step is started
  update public.create_drafts set status = 'ready', ideas = v_ideas, error_message = null where id = v_d;
  select * into r from public.start_create_post(v_g, v_owner, v_d, 0, '{"slide_count":4}');
  v_job := r.job_id;
  update public.jobs set status = 'running' where id = v_job;
  select public.stop_work(v_g, r.row_id) into v_t;
  perform isolation_test.record('stop', 'stop_work', 'postgres', 'a running job is asked to stop', v_t = 'stopping' and (select stop_requested and status = 'running' from public.jobs where id = v_job), v_t);
  update public.jobs set status = 'done' where id = v_job;
  update public.carousel_jobs set status = 'draft_ready', outline = '[{"type":"cover"},{"type":"step"},{"type":"cta"}]' where job_id = v_job;
  perform public.create_next();
  perform isolation_test.record('stop', 'create_next', 'postgres', 'nothing is started after a stop', not exists (select 1 from public.jobs where org_id = v_g and kind = 'video.motion') and (select status from public.create_drafts where id = r.row_id) = 'failed');
  select * into res from isolation_test.try('postgres', format('select public.stop_work(%L, %L)', v_g, r.row_id));
  perform isolation_test.record('stop', 'stop_work', 'postgres', 'stopping twice is refused', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));

  -- trying again carries on from the step that was done
  select * into r from public.start_create_post(v_g, v_owner, r.row_id, 0, '{"slide_count":4}');
  perform isolation_test.record('stop', 'start_create_post', 'postgres', 'try again goes on to the video, the slides are not paid for twice', r.kind = 'video.motion', coalesce(r.kind, '-'));
  select video_job_id into v_v from public.create_drafts where id = r.row_id;
  update public.jobs set status = 'running' where id = r.job_id;
  select public.stop_work(v_g, null, v_v) into v_t;
  perform isolation_test.record('stop', 'stop_work', 'postgres', 'a video is stopped by itself too', v_t = 'stopping' and (select stop_requested from public.jobs where id = r.job_id), v_t);
  select * into res from isolation_test.try('postgres', format('select public.stop_work(%L, null, %L)', isolation_test.id('org_b'), v_v));
  perform isolation_test.record('stop', 'stop_work', 'postgres', 'but not by another workspace', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));

  -- a job waiting for another try still holds credits: cancelling it gives them back
  perform public.credits_grant(v_g, 100, 'stop-test');
  insert into public.credit_ledger (org_id, user_id, job_id, kind, amount, ref) values (v_g, v_owner, r.job_id, 'reserve', -5, 'reserve');
  update public.jobs set status = 'queued', stop_requested = false where id = r.job_id;
  select public.stop_work(v_g, null, v_v) into v_t;
  perform isolation_test.record('stop', 'stop_work', 'postgres', 'what was held for a waiting job is given back', v_t = 'stopped' and (select coalesce(sum(amount), 0) = 0 from public.credit_ledger where org_id = v_g and job_id = r.job_id), v_t);
end;
$$;

-- Designed posts --------------------------------------------------------------------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; v_k text; res record; r record; v_d uuid; v_s uuid; v_job uuid; v_t text;
  v_ask jsonb := '{"ask":"A post about bread","platforms":["instagram"],"formats":["picture"]}';
  v_ideas jsonb := '[{"format":"picture","title":"Bread","look":"A calm still life."},{"format":"picture","title":"Rye","look":"A calm still life."},{"format":"picture","title":"Oven","look":"A calm still life."}]';
  v_design jsonb := '{"layout":"list","headline":"Fresh every morning"}';
begin
  insert into isolation_test.ids values ('dp_owner', '71000000-0000-0000-0000-000000000083');
  v_owner := isolation_test.id('dp_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dp_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('dp_owner', $q$select public.create_organization('Org Design','iso-org-design')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-design';
  select id into v_brand from public.brands where org_id = v_g limit 1;

  select row_id into v_d from public.start_create_ideas(v_g, v_brand, v_owner, v_ask);
  update public.create_drafts set status = 'ready', ideas = v_ideas, job_id = null where id = v_d;
  select * into r from public.start_create_post(v_g, v_owner, v_d, 0, '{"model":"gpt-image-2.6-sunburst","aspect_ratio":"4:5","variant_count":1,"design":"headline"}');
  select studio_job_id into v_s from public.create_drafts where id = r.row_id;
  perform isolation_test.record('design', 'create_step', 'postgres', 'the chosen layout is noted on the picture job', (select design->>'layout' from public.studio_jobs where id = v_s) = 'headline');
  select * into r from public.start_create_post(v_g, v_owner, v_d, 1, '{"model":"gpt-image-2.6-sunburst","aspect_ratio":"4:5","variant_count":1,"design":"<script>"}');
  perform isolation_test.record('design', 'create_step', 'postgres', 'an unknown layout is not kept', (select design is null from public.studio_jobs where id = (select studio_job_id from public.create_drafts where id = r.row_id)));

  select * into res from isolation_test.try('postgres', format('select public.start_studio_design(%L, %L, %L, %L)', v_g, v_owner, v_s, v_design));
  perform isolation_test.record('design', 'start_studio_design', 'postgres', 'refused before the picture is made', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  update public.studio_jobs set status = 'done', outputs = '[{"path":"p","raw_path":"r"}]', design = v_design where id = v_s;

  foreach v_k in array array['dp_owner','b_owner','anon'] loop
    select * into res from isolation_test.try(v_k, format('select public.start_studio_design(%L, %L, %L, %L)', v_g, v_owner, v_s, v_design));
    perform isolation_test.record('design', 'server only', v_k, 'browsers cannot call it directly', res.state = '42501', coalesce(res.msg, 'ACCEPTED'));
  end loop;
  select * into res from isolation_test.try('postgres', format('select public.start_studio_design(%L, %L, %L, %L)', isolation_test.id('org_b'), v_owner, v_s, v_design));
  perform isolation_test.record('design', 'start_studio_design', 'postgres', 'another workspace cannot change it', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('postgres', format('select public.start_studio_design(%L, %L, %L, %L)', v_g, v_owner, v_s, '{"layout":"list","headline":""}'));
  perform isolation_test.record('design', 'start_studio_design', 'postgres', 'a headline is needed', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));

  select public.start_studio_design(v_g, v_owner, v_s, v_design) into v_job;
  perform isolation_test.record('design', 'start_studio_design', 'postgres', 'it queues a free redo of the same artwork',
    (select kind = 'studio.generate' and (input_ref->>'compose')::boolean and org_id = v_g from public.jobs where id = v_job)
    and (select status = 'generating' and unsaved and job_id = v_job from public.studio_jobs where id = v_s));
  select * into res from isolation_test.try('postgres', format('select public.start_studio_design(%L, %L, %L, %L)', v_g, v_owner, v_s, v_design));
  perform isolation_test.record('design', 'start_studio_design', 'postgres', 'not while it is being drawn', res.state = 'P0001', coalesce(res.msg, 'ACCEPTED'));
  select * into res from isolation_test.try('dp_owner', format('update public.studio_jobs set design = %L where id = %L', v_design, v_s));
  perform isolation_test.record('design', 'studio_jobs', 'dp_owner', 'the words cannot be written from the browser', res.state = '42501' or res.rows_affected = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
end;
$$;

-- The Create chat ------------------------------------------------------------------------------------------------------
do $$
declare
  v_g uuid; v_brand uuid; v_owner uuid; res record; r record; v_first uuid;
  v_ask jsonb := '{"ask":"A post about bread","platforms":["instagram"],"formats":["picture"]}';
  v_ideas jsonb := '[{"format":"picture","title":"Bread","look":"A calm still life."},{"format":"picture","title":"Rye","look":"A calm still life."},{"format":"picture","title":"Oven","look":"A calm still life."}]';
begin
  insert into isolation_test.ids values ('cc_owner', '71000000-0000-0000-0000-000000000084');
  v_owner := isolation_test.id('cc_owner');
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cc_owner@isolation.test', '', now(), '{}', '{}', now(), now());
  select * into res from isolation_test.try('cc_owner', $q$select public.create_organization('Org Chat','iso-org-chat')$q$);
  select id into v_g from public.organizations where slug = 'iso-org-chat';
  select id into v_brand from public.brands where org_id = v_g limit 1;

  select row_id into v_first from public.start_create_ideas(v_g, v_brand, v_owner, v_ask);
  update public.create_drafts set status = 'ready', ideas = v_ideas, job_id = null, agent = 'picture', skill = 'offer', ai = 'claude', title = 'My chat', pinned = true where id = v_first;
  select * into r from public.start_create_post(v_g, v_owner, v_first, 0, '{"model":"gpt-image-2.6-sunburst","aspect_ratio":"4:5","variant_count":1}');
  select * into r from public.start_create_post(v_g, v_owner, v_first, 1, '{"model":"gpt-image-2.6-sunburst","aspect_ratio":"4:5","variant_count":1}');
  perform isolation_test.record('chat', 'copy_create_draft', 'postgres', 'another idea stays in the same conversation, with the same agent, skill and AI',
    (select thread_id = v_first and agent = 'picture' and skill = 'offer' and ai = 'claude' and title is null and not pinned from public.create_drafts where id = r.row_id) and r.row_id <> v_first);

  perform isolation_test.record('chat', 'create_drafts', 'b_owner', 'a stranger sees none of it', isolation_test.count_as('b_owner', format('select count(*)::int from public.create_drafts where org_id = %L', v_g)) in (0, -1));
  select * into res from isolation_test.try('cc_owner', format('update public.create_drafts set title = %L, pinned = false where id = %L', 'forged', v_first));
  perform isolation_test.record('chat', 'create_drafts', 'cc_owner', 'a chat cannot be renamed from the browser', res.state = '42501' or res.rows_affected = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('cc_owner', format('delete from public.create_drafts where id = %L', v_first));
  perform isolation_test.record('chat', 'create_drafts', 'cc_owner', 'or deleted from the browser', res.state = '42501' or res.rows_affected = 0, coalesce(res.msg, 'rows=' || res.rows_affected));
  select * into res from isolation_test.try('postgres', format('update public.create_drafts set ai = %L where id = %L', 'other', v_first));
  perform isolation_test.record('chat', 'create_drafts', 'postgres', 'only known AIs are kept', res.state is not null, coalesce(res.msg, 'ACCEPTED'));
end;
$$;

-- ==============================================================================
do $$
declare
  v_total int; v_failed int; r record;
begin
  select count(*), count(*) filter (where not ok) into v_total, v_failed from isolation_results;

  for r in
    select area, count(*) n, count(*) filter (where not ok) f
    from isolation_results group by area order by area
  loop
    raise notice '% : % checks, % failed', rpad(r.area, 10), r.n, r.f;
  end loop;

  if v_failed > 0 then
    for r in select * from isolation_results where not ok order by id loop
      raise warning 'FAIL [%] % | actor=% | % | %', r.area, r.subject, r.actor, r.op, coalesce(r.detail, '');
    end loop;
    raise exception 'ISOLATION SUITE FAILED: % of % checks failed', v_failed, v_total;
  end if;

  raise notice 'ISOLATION SUITE PASSED: % checks', v_total;
end;
$$;

rollback;
