-- ==============================================================================
-- Migration: 20261206000023_post_notifications.sql
-- Phase:     P05 section 8 (publish success / failure notifications)
-- Purpose:   Tell people how their post ended. Done in the database so it covers
--            every way a post can end (the engine, a refusal at claim time, the
--            crash rescue), and only once the outcome is recorded.
--            Told: whoever scheduled the post, and whoever sent its content for
--            review (or wrote it). Each person's switches for "Post published" and
--            "Post failed" apply. A failure with nobody left to tell goes to the
--            workspace's owners and admins.
-- Changes:   private.notify_post_outcome and its trigger on scheduled_posts.
-- ==============================================================================

create or replace function private.notify_post_outcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_title text;
  v_writer uuid;
  v_channel text;
  v_label text;
  v_people uuid[];
  v_user uuid;
  v_failed boolean := new.status = 'failed';
begin
  if new.content_item_id is not null then
    select c.title, coalesce(c.submitted_by, c.created_by) as writer into v_item
    from public.content_items c where c.id = new.content_item_id and c.org_id = new.org_id;
    if found then
      v_title := v_item.title;
      v_writer := v_item.writer;
    end if;
  end if;
  select a.display_name into v_channel
  from public.social_accounts a where a.id = new.social_account_id and a.org_id = new.org_id;

  v_label := coalesce(
    nullif(btrim(v_title), ''),
    nullif(btrim(left(split_part(btrim(new.caption), E'\n', 1), 80)), ''),
    'your post');

  select array_agg(m.user_id) into v_people
  from public.memberships m
  where m.org_id = new.org_id and m.status = 'active' and m.user_id in (new.created_by, v_writer);

  if v_people is null and v_failed then
    select array_agg(m.user_id) into v_people
    from public.memberships m
    where m.org_id = new.org_id and m.status = 'active' and m.role in ('owner', 'admin');
  end if;

  foreach v_user in array coalesce(v_people, '{}'::uuid[]) loop
    perform private.notify_user(
      new.org_id, v_user,
      case when v_failed then 'post_failed' else 'post_published' end,
      case when v_failed then 'Not published: ' else 'Published: ' end || v_label,
      case when v_failed
        then concat_ws(': ', v_channel, coalesce(nullif(btrim(new.last_error_message), ''), 'The post could not be sent.'))
        else 'Sent to ' || coalesce(v_channel, 'your channel') || '.' end,
      '/publishing?post=' || new.id::text);
  end loop;
  return null;
end;
$$;

create trigger trg_scheduled_posts_zz_notify after update on public.scheduled_posts
  for each row
  when (old.status is distinct from new.status and new.status in ('published', 'failed'))
  execute function private.notify_post_outcome();

revoke all on function private.notify_post_outcome() from public, anon, authenticated;
