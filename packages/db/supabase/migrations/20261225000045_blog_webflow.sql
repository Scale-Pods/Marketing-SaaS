-- ==============================================================================
-- Migration: 20261225000045_blog_webflow.sql
-- Purpose:   Webflow as a second kind of connected website.
--
--   * settings: where posts go on that website. For Webflow: the site, the collection and which of its fields gets what.
--     Nothing secret: the key stays in Vault.
--   * A Webflow key names no person, so the login name may be empty there.
--   * A Webflow site is recognised by its id. Its address changes when a domain is added, and must not make a second row:
--     the posts already sent belong to the first.
-- ==============================================================================
alter table public.blog_sites drop constraint blog_sites_kind_check;
alter table public.blog_sites add constraint blog_sites_kind_check check (kind in ('wordpress', 'webflow'));
alter table public.blog_sites drop constraint blog_sites_login_check;
alter table public.blog_sites add constraint blog_sites_login_check check (length(login) <= 200 and (kind <> 'wordpress' or length(login) >= 1));
alter table public.blog_sites
  add column settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 10000);
grant select (settings) on public.blog_sites to authenticated;

-- The same function with one more, optional, argument: the version of the app that is running until the deploy keeps working.
drop function public.blog_site_save(uuid, uuid, uuid, text, text, text, text, text, text, text, text);
create function public.blog_site_save(
  p_org uuid, p_brand uuid, p_user uuid, p_kind text, p_url text, p_name text,
  p_api_url text, p_admin_url text, p_account_name text, p_login text, p_secret text, p_settings jsonb default '{}'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_secret uuid;
begin
  if p_secret is null or length(p_secret) = 0 then
    raise exception 'a password is required';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'brand not found in this workspace';
  end if;
  if p_kind = 'webflow' then
    if coalesce(p_settings ->> 'siteId', '') = '' or coalesce(p_settings ->> 'collectionId', '') = '' then
      raise exception 'a Webflow site needs its site and collection';
    end if;
    update public.blog_sites s set url = p_url
      where s.brand_id = p_brand and s.kind = 'webflow' and s.settings ->> 'siteId' = p_settings ->> 'siteId' and s.url <> p_url
        and not exists (select 1 from public.blog_sites o where o.brand_id = p_brand and o.kind = 'webflow' and o.url = p_url);
  end if;

  insert into public.blog_sites (org_id, brand_id, kind, url, name, api_url, admin_url, account_name, login, connected_by, settings)
    values (p_org, p_brand, p_kind, p_url, p_name, p_api_url, p_admin_url, coalesce(p_account_name, ''), coalesce(p_login, ''), p_user, coalesce(p_settings, '{}'::jsonb))
    on conflict (brand_id, kind, url) do update
      set name = excluded.name, api_url = excluded.api_url, admin_url = excluded.admin_url, account_name = excluded.account_name,
          login = excluded.login, connected_by = excluded.connected_by, settings = excluded.settings, status = 'active'
    returning id, secret_id into v_id, v_secret;

  if v_secret is null then
    v_secret := vault.create_secret(p_secret, 'blog_site:' || v_id || ':' || gen_random_uuid());
    update public.blog_sites set secret_id = v_secret where id = v_id;
  else
    perform vault.update_secret(v_secret, p_secret);
  end if;
  return v_id;
end;
$$;
alter function public.blog_site_save(uuid, uuid, uuid, text, text, text, text, text, text, text, text, jsonb) owner to postgres;
revoke all on function public.blog_site_save(uuid, uuid, uuid, text, text, text, text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.blog_site_save(uuid, uuid, uuid, text, text, text, text, text, text, text, text, jsonb) to service_role;
