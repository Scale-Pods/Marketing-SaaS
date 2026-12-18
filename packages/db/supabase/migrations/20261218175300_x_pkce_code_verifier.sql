-- Add PKCE code_verifier support to social_connect_states for X (Twitter) OAuth 2.0.
alter table public.social_connect_states
  add column if not exists code_verifier text;

drop function if exists public.consume_connect_state(text);

create function public.consume_connect_state(p_hash text)
returns table (org_id uuid, brand_id uuid, user_id uuid, platform text, code_verifier text)
language sql
security definer
set search_path = ''
as $$
  update public.social_connect_states s
     set used_at = now()
   where s.state_hash = p_hash and s.used_at is null and s.expires_at > now()
  returning s.org_id, s.brand_id, s.user_id, s.platform, s.code_verifier;
$$;

alter function public.consume_connect_state(text) owner to postgres;
revoke all on function public.consume_connect_state(text) from public, anon, authenticated;
grant execute on function public.consume_connect_state(text) to service_role;
