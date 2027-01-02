-- ==============================================================================
-- Migration: 20270110000084_create_chat.sql
-- Purpose:   The Create screen as a chat: a conversation can hold several posts, is named and pinned like a chat, and
--            remembers which agent, skill and AI it was started with.
-- Adds:      create_drafts.thread_id, agent, skill, ai, title, pinned
-- Changes:   private.copy_create_draft keeps the new post in the same conversation
-- Only the server writes these, as for the rest of the table.
-- ==============================================================================

alter table public.create_drafts
  -- null: the conversation is this draft's own; otherwise the id of its first draft
  add column thread_id uuid,
  add column agent text not null default 'post' check (agent in ('post', 'picture', 'carousel', 'video')),
  add column skill text check (skill ~ '^[a-z]{1,30}$'),
  add column ai text not null default 'fast' check (ai in ('fast', 'claude', 'gemini', 'openai')),
  add column title text check (title = btrim(title) and char_length(title) between 1 and 120),
  add column pinned boolean not null default false;

create index idx_create_drafts_thread on public.create_drafts (org_id, thread_id) where thread_id is not null;

create or replace function private.copy_create_draft(d public.create_drafts, p_user uuid)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.create_drafts (org_id, brand_id, status, ask, notes, source_kind, signal_id, plan_post_id, source_post_id, platforms, formats, style_id, look_text,
    file_path, file_name, file_kind, file_use, ideas, question, material, created_by, thread_id, agent, skill, ai)
  values (d.org_id, d.brand_id, 'ready', d.ask, d.notes, d.source_kind, d.signal_id, d.plan_post_id, d.source_post_id, d.platforms, d.formats, d.style_id, d.look_text,
    d.file_path, d.file_name, d.file_kind, d.file_use, d.ideas, d.question, d.material, p_user, coalesce(d.thread_id, d.id), d.agent, d.skill, d.ai)
  returning id;
$$;
