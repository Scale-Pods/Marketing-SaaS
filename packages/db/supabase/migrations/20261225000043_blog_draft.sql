-- ==============================================================================
-- Migration: 20261225000043_blog_draft.sql
-- Purpose:   A blog post written by the AI remembers the job that wrote it.
--   Unique: however often a job is delivered, it can leave only one post behind.
--   People cannot set it: the column is not in the insert and update rights given to signed-in users (migration 42).
-- ==============================================================================
alter table public.blog_posts add column draft_job_id uuid unique references public.jobs(id) on delete set null;
