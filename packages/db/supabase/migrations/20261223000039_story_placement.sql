-- A post made from approved content keeps the publishing choice "Instagram Story".
-- Same function as in 20261205000022_publish_approval, with only the platform_options line changed.
create or replace function private.guard_post_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.content_items%rowtype;
  v_caption text;
  v_reason text;
begin
  if tg_op = 'UPDATE' then
    if new.content_item_id is distinct from old.content_item_id then
      -- the one legitimate change: the content was deleted and the foreign key cleared the link
      if new.content_item_id is null and pg_trigger_depth() > 1
         and not exists (select 1 from public.content_items c where c.id = old.content_item_id) then
        if new.status = 'scheduled' then
          new.status := 'canceled';
          new.scheduled_for := null;
          new.last_error_code := 'CONTENT_DELETED';
          new.last_error_message := 'The content this post was made from was deleted, so it will not be sent.';
        end if;
        return new;
      end if;
      raise exception 'A post stays linked to the content it was made from.' using errcode = 'P0001';
    end if;
    -- already on its way, or finished: leave it exactly as the engine has it
    if new.status in ('publishing', 'published') or old.status = 'publishing' then
      return new;
    end if;
  elsif new.status in ('publishing', 'published') then
    return new;
  end if;

  if new.content_item_id is null then
    -- file paths are only ever copied from approved content, never written by hand
    if exists (select 1 from jsonb_array_elements(new.media) m where jsonb_typeof(m) = 'object' and m ? 'path') then
      raise exception 'Attach files with the upload button.' using errcode = 'P0001';
    end if;
  else
    select * into v_item from public.content_items c where c.id = new.content_item_id;
    if not found or v_item.org_id <> new.org_id or v_item.brand_id <> new.brand_id then
      raise exception 'That content was not found for this brand.' using errcode = 'P0001';
    end if;
    -- the content decides what is posted, whatever the request said
    if new.status in ('draft', 'scheduled') then
      v_caption := public.post_caption(v_item);
      if new.status = 'scheduled' and length(v_caption) > 5000 then
        raise exception 'The text is longer than 5,000 characters. Shorten it before publishing.' using errcode = 'P0001';
      end if;
      new.caption := left(v_caption, 5000);
      new.media := coalesce((
        select jsonb_agg(jsonb_build_object('path', m.path, 'kind', m.kind) order by m.position)
        from public.content_item_media m where m.content_item_id = v_item.id), '[]'::jsonb);
      -- Where the approved files go (an Instagram Story instead of the feed) is chosen when publishing and adds
      -- no words, so that one choice is kept. Everything else is dropped.
      new.platform_options := case when new.platform_options ->> 'placement' = 'story'
        then jsonb_build_object('placement', 'story') else '{}'::jsonb end;
    end if;
  end if;

  if new.status = 'scheduled' and (
       tg_op = 'INSERT' or old.status is distinct from 'scheduled' or new.scheduled_for is distinct from old.scheduled_for
       or new.caption is distinct from old.caption or new.media is distinct from old.media) then
    v_reason := private.publish_block_reason(new.org_id, new.content_item_id, new.brand_id);
    if v_reason is not null then
      raise exception '%', v_reason using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' or old.status is distinct from 'scheduled' then
      new.last_error_code := null;
      new.last_error_message := null;
    end if;
  end if;
  return new;
end;
$$;
