-- ==============================================================================
-- Migration: 20261225000042_blog.sql
-- Purpose:   Blog posts, written once in a neutral form and later sent to any website.
--
--   * blog_posts holds one post. `body` is a list of plain blocks (packages/shared/src/blog.ts), never HTML, so the
--     same post can be shown in our preview, downloaded, or sent to WordPress, Webflow and others.
--   * People with edit access to the blog write posts directly under RLS. They can only touch the writing: where a
--     post stands (status and who decided) is not writable from outside, only through the functions below.
--   * Every post needs an approval, on every plan. Who may approve is the same as for social posts
--     (private.review_level), and where the plan asks for a second person, the writer cannot approve.
--   * An approval is for the text that was read: changing an approved post makes it a draft again.
-- ==============================================================================

create table public.blog_posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 100),
  category text not null default '' check (length(category) <= 60),
  author_name text not null default '' check (length(author_name) <= 100),
  excerpt text not null default '' check (length(excerpt) <= 500),
  meta_title text not null default '' check (length(meta_title) <= 120),
  meta_description text not null default '' check (length(meta_description) <= 320),
  cover_asset_id uuid references public.media_assets(id) on delete set null,
  cover_alt text not null default '' check (length(cover_alt) <= 300),
  body jsonb not null default '[]'::jsonb check (jsonb_typeof(body) = 'array' and octet_length(body::text) <= 400000),
  faqs jsonb not null default '[]'::jsonb check (jsonb_typeof(faqs) = 'array' and octet_length(faqs::text) <= 60000),
  cta jsonb not null default '{}'::jsonb check (jsonb_typeof(cta) = 'object' and octet_length(cta::text) <= 4000),
  template text not null default 'classic' check (template in ('classic', 'magazine', 'minimal', 'bold')),
  theme text not null default 'light' check (theme in ('light', 'dark')),
  status text not null default 'draft' check (status in ('draft', 'in_review', 'approved', 'sent_back')),
  -- goes up by one with every change to the writing
  version int not null default 1 check (version >= 1),
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz,
  submit_note text check (submit_note is null or length(submit_note) <= 1000),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 1000),
  created_by uuid references auth.users(id) on delete set null,
  edited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, slug)
);
create index idx_blog_posts_org_brand on public.blog_posts (org_id, brand_id, updated_at desc);

create trigger trg_blog_posts_updated_at before update on public.blog_posts
  for each row execute function private.set_updated_at();
create trigger trg_blog_posts_immutable_org before update on public.blog_posts
  for each row execute function private.prevent_org_id_change();
create trigger trg_blog_posts_immutable_brand before update on public.blog_posts
  for each row execute function private.prevent_brand_id_change();

-- ------------------------------------------------------------------------------
-- The rules every write goes through, whoever makes it
-- ------------------------------------------------------------------------------
create or replace function private.guard_blog_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.brands b where b.id = new.brand_id and b.org_id = new.org_id) then
      raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
    end if;
    if new.status <> 'draft' then
      raise exception 'A new blog post starts as a draft.' using errcode = 'P0001';
    end if;
    if v_uid is not null then
      new.created_by := v_uid;
      new.edited_by := v_uid;
    end if;
    new.version := 1;
  end if;

  if new.cover_asset_id is not null and (tg_op = 'INSERT' or new.cover_asset_id is distinct from old.cover_asset_id)
     and not exists (select 1 from public.media_assets m where m.id = new.cover_asset_id and m.org_id = new.org_id) then
    raise exception 'That picture was not found. Upload it again.' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;

  if (new.title, new.slug, new.category, new.author_name, new.excerpt, new.meta_title, new.meta_description, new.cover_asset_id,
      new.cover_alt, new.body, new.faqs, new.cta, new.template, new.theme)
     is distinct from
     (old.title, old.slug, old.category, old.author_name, old.excerpt, old.meta_title, old.meta_description, old.cover_asset_id,
      old.cover_alt, old.body, old.faqs, old.cta, old.template, old.theme) then
    new.version := old.version + 1;
    new.edited_by := coalesce(v_uid, new.edited_by);
    -- what was read is no longer what is there; a sent-back post stays marked until it is sent again
    if old.status in ('in_review', 'approved') then
      new.status := 'draft';
      new.submitted_by := null; new.submitted_at := null; new.submit_note := null;
      new.decided_by := null; new.decided_at := null; new.decision_note := null;
    end if;
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if old.status <> 'in_review' then
      raise exception 'Only a post that is waiting for approval can be approved.' using errcode = '42501';
    end if;
    if new.decided_by is null or private.review_level(new.org_id, new.decided_by) < 3 then
      raise exception 'You are not allowed to approve blog posts.' using errcode = '42501';
    end if;
    if private.two_person_rule(new.org_id, new.decided_by)
       and new.decided_by in (new.submitted_by, new.created_by, new.edited_by) then
      raise exception 'You wrote or sent this post, so someone else has to approve it.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_blog_post() from public, anon, authenticated;
create trigger trg_blog_posts_guard before insert or update on public.blog_posts
  for each row execute function private.guard_blog_post();

-- ------------------------------------------------------------------------------
-- RLS: members read; blog editors write; blog "full" deletes, and a writer may delete their own unapproved draft
-- ------------------------------------------------------------------------------
alter table public.blog_posts enable row level security;
create policy blog_posts_select on public.blog_posts for select to authenticated using (private.is_member(org_id));
create policy blog_posts_insert on public.blog_posts for insert to authenticated
  with check (private.feature_level(org_id, 'blog') >= 2);
create policy blog_posts_update on public.blog_posts for update to authenticated
  using (private.feature_level(org_id, 'blog') >= 2) with check (private.feature_level(org_id, 'blog') >= 2);
create policy blog_posts_delete on public.blog_posts for delete to authenticated
  using (private.feature_level(org_id, 'blog') >= 3
         or (private.feature_level(org_id, 'blog') >= 2 and created_by = (select auth.uid()) and status in ('draft', 'sent_back')));

-- Column rights: only the writing can be sent in. Status, version and who decided are left out on purpose.
revoke all on public.blog_posts from anon, authenticated;
grant select, delete on public.blog_posts to authenticated;
grant insert (org_id, brand_id, title, slug, category, author_name, excerpt, meta_title, meta_description, cover_asset_id, cover_alt, body, faqs, cta, template, theme)
  on public.blog_posts to authenticated;
grant update (title, slug, category, author_name, excerpt, meta_title, meta_description, cover_asset_id, cover_alt, body, faqs, cta, template, theme)
  on public.blog_posts to authenticated;
grant all on public.blog_posts to service_role;

-- ------------------------------------------------------------------------------
-- Send for approval, take back, decide
-- ------------------------------------------------------------------------------
create or replace function public.submit_blog_post(p_post uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_post record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_user uuid;
begin
  select b.* into v_post from public.blog_posts b where b.id = p_post for update;
  if v_actor is null or not found or private.feature_level(v_post.org_id, 'blog') < 2 then
    raise exception 'You are not allowed to send this post for approval.' using errcode = '42501';
  end if;
  if v_post.status not in ('draft', 'sent_back') then
    raise exception 'This post was already sent for approval.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(v_post.body) = 0 then
    raise exception 'Write something before sending this post for approval.' using errcode = 'P0001';
  end if;

  update public.blog_posts
  set status = 'in_review', submitted_by = v_actor, submitted_at = now(), submit_note = v_note,
      decided_by = null, decided_at = null, decision_note = null
  where id = p_post;

  for v_user in
    select m.user_id from public.memberships m
    where m.org_id = v_post.org_id and m.status = 'active' and m.user_id <> v_actor
      and private.review_level(v_post.org_id, m.user_id) >= 3
      and not (private.two_person_rule(v_post.org_id, m.user_id) and coalesce(m.user_id in (v_post.created_by, v_post.edited_by), false))
  loop
    perform private.notify_user(v_post.org_id, v_user, 'assigned_for_review', 'Blog post to approve: ' || v_post.title, v_note, '/blog/' || p_post::text);
  end loop;
end;
$$;

create or replace function public.withdraw_blog_post(p_post uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post record;
begin
  select b.org_id, b.status into v_post from public.blog_posts b where b.id = p_post for update;
  if not found or private.feature_level(v_post.org_id, 'blog') < 2 then
    raise exception 'You are not allowed to change this post.' using errcode = '42501';
  end if;
  if v_post.status <> 'in_review' then
    raise exception 'This post is not waiting for approval.' using errcode = 'P0001';
  end if;
  update public.blog_posts set status = 'draft', submitted_by = null, submitted_at = null, submit_note = null where id = p_post;
end;
$$;

-- p_version is the version the person read. A post changed in the meantime cannot be approved unread.
create or replace function public.decide_blog_post(p_post uuid, p_version int, p_decision text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_post record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_slug text;
begin
  if p_decision is null or p_decision not in ('approve', 'send_back') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  select b.* into v_post from public.blog_posts b where b.id = p_post for update;
  if v_actor is null or not found or private.review_level(v_post.org_id, v_actor) < 3 then
    raise exception 'You are not allowed to approve blog posts.' using errcode = '42501';
  end if;
  if v_post.status <> 'in_review' then
    raise exception 'This post is not waiting for approval.' using errcode = 'P0001';
  end if;
  if p_version is distinct from v_post.version then
    raise exception 'This post was changed after you opened it. Read it again first.' using errcode = 'P0001';
  end if;
  if p_decision = 'send_back' and v_note is null then
    raise exception 'Say what should change, so the writer knows what to do.' using errcode = 'P0001';
  end if;

  -- the guard trigger checks the approver, including the second-person rule
  update public.blog_posts
  set status = case when p_decision = 'approve' then 'approved' else 'sent_back' end,
      decided_by = v_actor, decided_at = now(), decision_note = v_note
  where id = p_post;

  select o.slug into v_slug from public.organizations o where o.id = v_post.org_id;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (v_post.org_id, coalesce(v_slug, 'unknown'), v_actor,
          case when p_decision = 'approve' then 'blog.approved' else 'blog.sent_back' end,
          'blog_post', p_post::text, jsonb_build_object('version', v_post.version, 'note', v_note));

  if v_post.submitted_by is distinct from v_actor then
    perform private.notify_user(
      v_post.org_id, v_post.submitted_by,
      case when p_decision = 'approve' then 'approved' else 'sent_back' end,
      case when p_decision = 'approve' then 'Approved: ' else 'Sent back: ' end || v_post.title,
      v_note, '/blog/' || p_post::text);
  end if;
end;
$$;

revoke all on function public.submit_blog_post(uuid, text) from public, anon;
revoke all on function public.withdraw_blog_post(uuid) from public, anon;
revoke all on function public.decide_blog_post(uuid, int, text, text) from public, anon;
grant execute on function public.submit_blog_post(uuid, text) to authenticated;
grant execute on function public.withdraw_blog_post(uuid) to authenticated;
grant execute on function public.decide_blog_post(uuid, int, text, text) to authenticated;

-- ------------------------------------------------------------------------------
-- The blog becomes a feature of its own in Team & access. People without a set level get their role's default.
-- ------------------------------------------------------------------------------
create or replace function public.my_feature_levels(p_org uuid)
returns table (feature text, level integer)
language sql
stable
security definer
set search_path = ''
as $$
  select f.feature, private.feature_level(p_org, f.feature)
  from unnest(array[
    'brand', 'intelligence', 'competitors', 'trends', 'trend_alerts',
    'strategy', 'content_factory', 'studio', 'carousel_studio',
    'video_studio', 'review', 'board', 'calendar', 'publishing', 'blog',
    'analytics', 'leads', 'team'
  ]) as f(feature)
  where private.is_member(p_org);
$$;

-- Pictures for blog posts, so a writer needs no access to AI Studio to add one.
alter table public.media_assets drop constraint if exists media_assets_kind_check;
alter table public.media_assets
  add constraint media_assets_kind_check
  check (kind in ('logo', 'post-image', 'post-video', 'pdf', 'reference-image', 'brand-cover', 'brand-asset', 'blog-image'));
