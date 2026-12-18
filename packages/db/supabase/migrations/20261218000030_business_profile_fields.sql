-- ==============================================================================
-- Migration: business profile fields (Business screen redesign)
--
-- The Business screen now collects: brand guidelines, a one-line brand voice, target
-- platforms, a street address, operating hours and free-form notes. They sit on the
-- existing brand_profiles row, so its RLS policies already cover them.
-- It also allows two new kinds of uploaded file on a business profile: the cover
-- banner and brand assets (images and PDFs).
-- ==============================================================================

alter table public.brand_profiles
  add column if not exists brand_guidelines text check (length(brand_guidelines) <= 3000),
  add column if not exists brand_voice_summary text check (length(brand_voice_summary) <= 1000),
  add column if not exists target_platforms text[] not null default '{linkedin,instagram}'::text[]
    check (target_platforms <@ array['instagram', 'facebook', 'linkedin', 'youtube', 'twitter']::text[]),
  add column if not exists contact_address text check (length(contact_address) <= 300),
  add column if not exists operating_hours text check (length(operating_hours) <= 200),
  add column if not exists additional_notes text check (length(additional_notes) <= 3000);

alter table public.media_assets drop constraint if exists media_assets_kind_check;
alter table public.media_assets
  add constraint media_assets_kind_check
  check (kind in ('logo', 'post-image', 'post-video', 'pdf', 'reference-image', 'brand-cover', 'brand-asset'));

-- The name the person gave the file, shown in the asset list (never used to build a storage path).
alter table public.media_assets add column if not exists original_name text check (length(original_name) <= 200);
