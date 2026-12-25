-- ==============================================================================
-- Migration: 20261225000048_analytics_insights.sql
-- Purpose:   The AI's advice on a brand's recent posts (Analytics).
--   * Read by members with analytics access, like the numbers themselves. Written by the server only.
--   * One job leaves one result, however often it is delivered.
-- ==============================================================================
create table public.analytics_insights (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  job_id uuid unique references public.jobs(id) on delete set null,
  posts_analyzed int not null check (posts_analyzed >= 0),
  period_from timestamptz not null,
  period_to timestamptz not null,
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 20000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index idx_analytics_insights_org_brand on public.analytics_insights (org_id, brand_id, created_at desc);

create or replace function private.check_insights_brand()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.brands b where b.id = new.brand_id and b.org_id = new.org_id) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.check_insights_brand() from public, anon, authenticated;

create trigger trg_analytics_insights_brand before insert or update of brand_id on public.analytics_insights
  for each row execute function private.check_insights_brand();
create trigger trg_analytics_insights_immutable_org before update on public.analytics_insights
  for each row execute function private.prevent_org_id_change();
create trigger trg_analytics_insights_immutable_brand before update on public.analytics_insights
  for each row execute function private.prevent_brand_id_change();

alter table public.analytics_insights enable row level security;
create policy analytics_insights_select on public.analytics_insights for select to authenticated using (private.feature_level(org_id, 'analytics') >= 1);
create policy analytics_insights_insert on public.analytics_insights for insert to authenticated with check (false);
create policy analytics_insights_update on public.analytics_insights for update to authenticated using (false) with check (false);
create policy analytics_insights_delete on public.analytics_insights for delete to authenticated using (false);

revoke all on public.analytics_insights from public, anon, authenticated;
grant select on public.analytics_insights to authenticated;
grant all on public.analytics_insights to service_role;
