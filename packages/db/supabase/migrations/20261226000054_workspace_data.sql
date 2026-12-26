-- ==============================================================================
-- Migration: 20261226000054_workspace_data.sql
-- Purpose:   Settings, Your data: "Export" and "Delete this workspace".
--
--   * An owner or admin asks for a full export of the workspace's data (a job the worker turns into a zip).
--     One at a time, three a day. The file is kept for 7 days.
--   * The owner schedules the workspace for deletion. For 30 days it is locked: members lose access, the owner can
--     still sign in to cancel or export, nothing is published and no AI runs. After that the worker claims it,
--     deletes its files, proves they are gone, and only then deletes the rows.
--   * What outlives a deleted workspace: a record of the deletion and of the payments (tax law), and the older log
--     entries with their details removed.
--
-- A hole closed here: owners and admins held column permission to UPDATE organizations.status, so a locked
-- workspace could be re-opened with one API call. Status now changes only through the functions below.
-- ==============================================================================

alter table public.organizations
  add column suspended_reason text check (suspended_reason in ('deletion')),
  add column deletion_requested_at timestamptz,
  add column deletion_requested_by uuid references auth.users(id) on delete set null,
  add column deletion_scheduled_for timestamptz,
  -- set by the worker just before it deletes the first file; from then on there is no way back
  add column deletion_started_at timestamptz,
  add constraint organizations_deletion_pair check ((deletion_requested_at is null) = (deletion_scheduled_for is null));

revoke update (status) on public.organizations from authenticated;

-- ------------------------------------------------------------------------------
-- 1. Exports (written only by the functions below)
-- ------------------------------------------------------------------------------
create table public.data_exports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  -- 'pending' means the job is still queued, running or failed: read the job for which.
  status text not null default 'pending' check (status in ('pending', 'ready', 'expired')),
  -- only owners and admins can read this row, so only they learn where the file is
  object_key text check (object_key is null or (length(object_key) <= 400 and object_key like 'org/' || org_id::text || '/exports/%')),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  table_counts jsonb not null default '{}'::jsonb check (jsonb_typeof(table_counts) = 'object'),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index idx_data_exports_org_created on public.data_exports (org_id, created_at desc);

alter table public.data_exports enable row level security;

create policy data_exports_select on public.data_exports for select to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
create policy data_exports_insert on public.data_exports for insert to authenticated with check (false);
create policy data_exports_update on public.data_exports for update to authenticated using (false);
create policy data_exports_delete on public.data_exports for delete to authenticated using (false);

revoke all on public.data_exports from public, anon, authenticated;
grant select on public.data_exports to authenticated;

create function public.request_data_export(p_org uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_org record;
  v_role public.org_role;
  v_job uuid;
begin
  if v_actor is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select m.role into v_role from public.memberships m where m.org_id = p_org and m.user_id = v_actor and m.status = 'active';
  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only an owner or admin can export workspace data.' using errcode = '42501';
  end if;
  -- the lock makes "one at a time" true when two people press the button together
  select o.slug, o.status, o.suspended_reason, o.deletion_started_at into v_org from public.organizations o where o.id = p_org for update;
  -- A workspace waiting to be deleted can still be exported by its owner, until the files start to go.
  if not (v_org.status = 'active'
          or (v_org.status = 'suspended' and v_org.suspended_reason = 'deletion' and v_org.deletion_started_at is null and v_role = 'owner')) then
    raise exception 'This workspace cannot be exported now.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.data_exports e join public.jobs j on j.id = e.job_id
    where e.org_id = p_org and e.status = 'pending' and j.status in ('queued', 'running')
  ) then
    raise exception 'EXPORT_IN_PROGRESS: An export is already being prepared.' using errcode = 'P0001';
  end if;
  -- a failed one does not use up the day
  if (select count(*) from public.data_exports e left join public.jobs j on j.id = e.job_id
       where e.org_id = p_org and e.created_at > now() - interval '24 hours'
         and (e.status <> 'pending' or j.status in ('queued', 'running', 'done'))) >= 3 then
    raise exception 'EXPORT_LIMIT: At most 3 exports a day. Please try again tomorrow.' using errcode = 'P0001';
  end if;

  insert into public.jobs (org_id, kind, status, created_by, input_ref)
  values (p_org, 'data.export', 'queued', v_actor, '{}'::jsonb)
  returning id into v_job;
  insert into public.data_exports (org_id, requested_by, job_id) values (p_org, v_actor, v_job);

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, v_org.slug, v_actor, 'data.export_requested', 'job', v_job::text, '{}'::jsonb);
  return v_job;
end;
$$;

-- Worker: the zip is in storage.
create function public.data_export_finish(p_job uuid, p_key text, p_size bigint, p_counts jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.data_exports;
begin
  select * into v_row from public.data_exports e where e.job_id = p_job for update;
  if not found then
    raise exception 'No export belongs to this job' using errcode = 'P0002';
  end if;
  update public.data_exports
     set status = 'ready', object_key = p_key, size_bytes = p_size, table_counts = coalesce(p_counts, '{}'::jsonb),
         finished_at = now(), expires_at = now() + interval '7 days'
   where id = v_row.id;
  perform private.notify_user(v_row.org_id, v_row.requested_by, 'data_export_ready', 'Your workspace export is ready',
    'Download it from Settings, Your data. It is kept for 7 days.', '/settings/data');
end;
$$;

-- Worker: exports whose 7 days are up. It deletes each file and only then marks it expired, so a failed delete is
-- found again on the next run instead of being forgotten.
create function public.data_exports_due_for_expiry()
returns table (id uuid, org_id uuid, object_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.org_id, e.object_key from public.data_exports e
  where e.status = 'ready' and e.expires_at < now()
  order by e.expires_at
  limit 100;
$$;

create function public.data_export_mark_expired(p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.data_exports set status = 'expired' where id = p_id and status = 'ready';
$$;

-- ------------------------------------------------------------------------------
-- 2. Scheduled deletion
-- ------------------------------------------------------------------------------
-- Deleting must never leave a card being charged for a workspace that is gone. A plan that has been cancelled and
-- runs to the end of its period does not block; 'manual' plans have no card.
create function private.will_be_charged(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.org_id = p_org and s.provider <> 'manual' and s.status in ('active', 'past_due', 'halted') and not s.cancel_requested
  );
$$;

create function public.request_workspace_deletion(p_org uuid, p_confirm_name text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_org record;
  v_when timestamptz := now() + interval '30 days';
begin
  if v_actor is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = v_actor and m.role = 'owner' and m.status = 'active') then
    raise exception 'Only the owner can delete the workspace.' using errcode = '42501';
  end if;
  select o.slug, o.name, o.status into v_org from public.organizations o where o.id = p_org for update;
  if v_org.status <> 'active' then
    raise exception 'This workspace cannot be deleted now.' using errcode = '42501';
  end if;
  if p_confirm_name is null or btrim(p_confirm_name) <> btrim(v_org.name) then
    raise exception 'CONFIRM_NAME: Type the workspace name exactly to confirm.' using errcode = 'P0001';
  end if;
  if private.will_be_charged(p_org) then
    raise exception 'CANCEL_SUBSCRIPTION_FIRST: Cancel your plan in Settings, Billing before deleting the workspace.' using errcode = 'P0001';
  end if;

  update public.organizations
     set status = 'suspended', suspended_reason = 'deletion',
         deletion_requested_at = now(), deletion_requested_by = v_actor, deletion_scheduled_for = v_when
   where id = p_org;

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, v_org.slug, v_actor, 'workspace.deletion_requested', 'organization', p_org::text,
          jsonb_build_object('scheduled_for', v_when));
  return v_when;
end;
$$;

create function public.cancel_workspace_deletion(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_org record;
begin
  if v_actor is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = v_actor and m.role = 'owner' and m.status = 'active') then
    raise exception 'Only the owner can cancel the deletion.' using errcode = '42501';
  end if;
  select o.slug, o.status, o.suspended_reason, o.deletion_started_at into v_org from public.organizations o where o.id = p_org for update;
  if v_org.status <> 'suspended' or v_org.suspended_reason is distinct from 'deletion' then
    raise exception 'This workspace is not waiting to be deleted.' using errcode = '42501';
  end if;
  if v_org.deletion_started_at is not null then
    raise exception 'DELETION_STARTED: The 30 days are over and the files are being deleted. It cannot be cancelled now.' using errcode = 'P0001';
  end if;

  update public.organizations
     set status = 'active', suspended_reason = null,
         deletion_requested_at = null, deletion_requested_by = null, deletion_scheduled_for = null
   where id = p_org;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, v_org.slug, v_actor, 'workspace.deletion_canceled', 'organization', p_org::text, '{}'::jsonb);
end;
$$;

-- Nothing that fell due while the workspace was locked goes out late without someone asking for it. A trigger, so the
-- guard that keeps browsers away from publishing fields knows this is the system and not the person who pressed
-- cancel.
create function private.fail_posts_missed_while_locked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.scheduled_posts p
     set status = 'failed', locked_at = null, last_error_code = 'WORKSPACE_LOCKED',
         last_error_message = 'The workspace was locked when this post was due, so it was not sent. Retry or reschedule it.'
   where p.org_id = new.id and p.status = 'scheduled' and p.scheduled_for <= now();
  return null;
end;
$$;
alter function private.fail_posts_missed_while_locked() owner to postgres;
revoke all on function private.fail_posts_missed_while_locked() from public, anon, authenticated;
create trigger trg_organizations_unlocked after update of status on public.organizations
  for each row when (old.suspended_reason = 'deletion' and new.status = 'active')
  execute function private.fail_posts_missed_while_locked();

-- Worker: workspaces whose 30 days are up.
create function public.workspaces_due_for_deletion()
returns table (id uuid, slug text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.slug from public.organizations o
  where o.status = 'suspended' and o.suspended_reason = 'deletion' and o.deletion_scheduled_for <= now()
  order by o.deletion_scheduled_for
  limit 100;
$$;

-- Worker: claim the workspace BEFORE touching a file. It takes the same row lock as cancel, so either the owner's
-- cancel wins (and no file is touched) or the claim does (and cancel is refused). Running it again is fine.
create function public.begin_workspace_deletion(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.organizations o
   where o.id = p_org and o.status = 'suspended' and o.suspended_reason = 'deletion' and o.deletion_scheduled_for <= now()
   for update;
  if not found then
    raise exception 'NOT_DUE: this workspace is not due for deletion' using errcode = 'P0001';
  end if;
  if private.will_be_charged(p_org) then
    raise exception 'CANCEL_SUBSCRIPTION_FIRST: this workspace has a plan that will still be charged' using errcode = 'P0001';
  end if;
  update public.organizations set deletion_started_at = coalesce(deletion_started_at, now()) where id = p_org;
end;
$$;

-- Worker: after the files are proven gone.
create function public.finalize_workspace_deletion(p_org uuid, p_files_removed int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org record;
  v_payments jsonb;
begin
  select o.slug, o.deletion_requested_by, o.deletion_requested_at into v_org from public.organizations o
   where o.id = p_org and o.status = 'suspended' and o.suspended_reason = 'deletion'
     and o.deletion_scheduled_for <= now() and o.deletion_started_at is not null
   for update;
  if not found then
    raise exception 'NOT_DUE: this workspace is not due for deletion' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'provider', i.provider, 'provider_invoice_id', i.provider_invoice_id, 'provider_payment_id', i.provider_payment_id,
      'provider_subscription_id', i.provider_subscription_id, 'amount_minor', i.amount_minor, 'currency', i.currency,
      'status', i.status, 'paid_at', i.paid_at, 'created_at', i.created_at) order by i.created_at), '[]'::jsonb)
    into v_payments
    from public.invoices i where i.org_id = p_org;

  -- The log stays (who did what, when) without the workspace's content: names, notes and email addresses go.
  update public.audit_log set metadata = '{}'::jsonb where org_id = p_org;
  -- The entry keeps the slug after the workspace row is gone (audit_log.org_id is set to null by the delete).
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, v_org.slug, null, 'workspace.deleted', 'organization', p_org::text,
          jsonb_build_object('requested_by', v_org.deletion_requested_by, 'requested_at', v_org.deletion_requested_at,
                             'files_removed', p_files_removed, 'payments', v_payments));
  delete from public.organizations where id = p_org;
end;
$$;

-- A teammate of a locked workspace cannot read anything in it, their own membership included. This answers only for
-- the caller, and only yes or no, so the app can say "locked" instead of offering to create a new workspace.
create function public.has_locked_workspace()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    join public.organizations o on o.id = m.org_id and o.status = 'suspended'
    where m.user_id = (select auth.uid()) and m.status = 'active'
  );
$$;

-- ------------------------------------------------------------------------------
-- 3. What the export worker reads (service role only)
-- ------------------------------------------------------------------------------
-- One workspace's rows of one table, as JSON, minus the columns named in p_omit. The table must be a real table with
-- an org_id (or organizations itself) and must not be on the list of tables that never leave the database.
create function public.export_table_rows(p_org uuid, p_table text, p_omit text[], p_limit integer)
returns table (rows jsonb, total bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_col text;
  v_total bigint;
  v_rows jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 100000 then
    raise exception 'BAD_LIMIT: use 1 to 100000' using errcode = '22023';
  end if;
  if p_table in ('social_account_credentials', 'oauth_pending_pages', 'social_connect_states', 'webhook_receipts',
                 'billing_events', 'notifications', 'notification_prefs', 'analytics_sync_state', 'board_counters',
                 'data_exports', 'profiles', 'plans', 'plan_limits', 'ai_cost_table') then
    raise exception 'NOT_EXPORTABLE: %', p_table using errcode = '42501';
  end if;
  if p_table = 'organizations' then
    v_col := 'id';
  elsif exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = p_table and c.column_name = 'org_id') then
    v_col := 'org_id';
  else
    raise exception 'UNKNOWN_TABLE: %', p_table using errcode = '42704';
  end if;
  execute format('select count(*) from public.%I where %I = $1', p_table, v_col) into v_total using p_org;
  execute format('select coalesce(jsonb_agg(to_jsonb(t) - $2), ''[]''::jsonb) from (select * from public.%I where %I = $1 order by 1 limit %s) t',
                 p_table, v_col, p_limit)
    into v_rows using p_org, coalesce(p_omit, '{}'::text[]);
  return query select v_rows, v_total;
end;
$$;

-- The people in the workspace with the name and email they signed up with.
create function public.export_members(p_org uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', m.user_id, 'role', m.role, 'status', m.status, 'full_name', p.full_name, 'email', p.email, 'joined_at', m.created_at
    ) order by m.created_at), '[]'::jsonb)
  from public.memberships m left join public.profiles p on p.id = m.user_id
  where m.org_id = p_org;
$$;

-- ------------------------------------------------------------------------------
-- 4. A locked workspace must not fill the trend-check queue: its watches stay due for the whole 30 days, and would
--    crowd everyone else's out of each batch.
-- ------------------------------------------------------------------------------
create or replace function public.claim_due_watches(p_limit int default 20)
returns table (job_id uuid, run_id uuid, watch_id uuid, org_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  s record;
begin
  for r in
    select t.id from public.trend_watches t
     where t.status in ('active', 'budget_paused') and t.next_run_at <= now()
       and not exists (select 1 from public.organizations o where o.id = t.org_id and (o.ai_paused or o.status <> 'active'))
     order by t.next_run_at
     for update of t skip locked
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
  loop
    select * into s from public.start_watch_run(r.id, 'schedule', null);
    if s.job_id is not null then
      return query select s.job_id, s.run_id, r.id, s.org_id;
    end if;
  end loop;
end;
$$;

-- ------------------------------------------------------------------------------
-- 5. Who may call what
-- ------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.request_data_export(uuid)',
    'public.request_workspace_deletion(uuid, text)',
    'public.cancel_workspace_deletion(uuid)',
    'public.has_locked_workspace()'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  foreach f in array array[
    'public.data_export_finish(uuid, text, bigint, jsonb)',
    'public.data_exports_due_for_expiry()',
    'public.data_export_mark_expired(uuid)',
    'public.workspaces_due_for_deletion()',
    'public.begin_workspace_deletion(uuid)',
    'public.finalize_workspace_deletion(uuid, int)',
    'public.export_table_rows(uuid, text, text[], integer)',
    'public.export_members(uuid)',
    'public.claim_due_watches(int)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

alter function private.will_be_charged(uuid) owner to postgres;
revoke all on function private.will_be_charged(uuid) from public, anon, authenticated;
