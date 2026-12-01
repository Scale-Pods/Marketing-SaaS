import type { SupabaseClient } from "@supabase/supabase-js";
import type { BrandContext } from "@growth-os/shared";
import type { StudioCopy, StudioJob, StudioOutput, StudioSlide } from "@growth-os/db";
import { supabaseResearchStore } from "../research/store";

export interface StudioLook {
  id: string;
  label: string;
  direction: string;
  avoid: string;
  renders_text: boolean;
}

/** Everything the studio handlers need from storage. The real one uses the service role and always filters by org. */
export interface StudioStore {
  getStudio(id: string, orgId: string): Promise<StudioJob | null>;
  getStudioByJob(jobId: string, orgId: string): Promise<StudioJob | null>;
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  /** A workspace's own look with this key, if it has one. */
  workspaceLook(orgId: string, key: string): Promise<StudioLook | null>;
  /** Text describing where the idea came from (trend signal or strategy calendar item). */
  sourceText(s: StudioJob): Promise<string | null>;
  saveBrief(id: string, orgId: string, b: { copy: StudioCopy; subject: string; poster_line: string; image_prompt: string; slides: StudioSlide[] }): Promise<void>;
  saveProgress(id: string, orgId: string, patch: { outputs?: StudioOutput[]; slides?: StudioSlide[] }): Promise<void>;
  finish(id: string, orgId: string, patch: { status: "done" | "failed"; outputs?: StudioOutput[]; slides?: StudioSlide[]; error_message?: string | null; add_credits: number }): Promise<void>;
  fail(id: string, orgId: string, message: string): Promise<void>;
  /** The newest uploaded logo for this brand (or the workspace), as a storage key. */
  logoKey(orgId: string, brandId: string): Promise<string | null>;
  recordAsset(a: { orgId: string; brandId: string; path: string; sizeBytes: number; width: number; height: number; userId: string | null }): Promise<void>;
}

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabaseStudioStore(db: SupabaseClient): StudioStore {
  const research = supabaseResearchStore(db);
  return {
    async getStudio(id, orgId) {
      const { data, error } = await db.from("studio_jobs").select("*").eq("id", id).eq("org_id", orgId).maybeSingle();
      must(error, "load studio job");
      return (data as StudioJob | null) ?? null;
    },
    async getStudioByJob(jobId, orgId) {
      const { data, error } = await db.from("studio_jobs").select("*").eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      must(error, "load studio job");
      return (data as StudioJob | null) ?? null;
    },
    loadBrandContext: (orgId, brandId) => research.loadBrandContext(orgId, brandId),
    async workspaceLook(orgId, key) {
      const { data, error } = await db.from("style_presets").select("style_key, label, direction, avoid, renders_text").eq("org_id", orgId).eq("style_key", key).eq("enabled", true).maybeSingle();
      must(error, "load workspace look");
      return data ? { id: data.style_key, label: data.label, direction: data.direction, avoid: data.avoid, renders_text: data.renders_text } : null;
    },
    async sourceText(s) {
      if (s.source_kind === "trend" && s.source_ref.signal_id) {
        const { data } = await db.from("trend_signals").select("source, topic, relevance_reason").eq("id", s.source_ref.signal_id).eq("org_id", s.org_id).maybeSingle();
        return data ? `Trend from ${data.source}: ${data.topic}${data.relevance_reason ? `\nWhy it matters: ${data.relevance_reason}` : ""}` : null;
      }
      if (s.source_kind === "strategy" && s.source_ref.strategy_id) {
        const { data } = await db.from("strategies").select("content_calendar").eq("id", s.source_ref.strategy_id).eq("org_id", s.org_id).maybeSingle();
        const item = (data?.content_calendar as { title?: string; hook?: string; pillar?: string; content_type?: string }[] | undefined)?.[s.source_ref.calendar_index ?? 0];
        return item ? `Planned post: ${item.title ?? ""}${item.hook ? `\nHook idea: ${item.hook}` : ""}${item.pillar ? `\nContent pillar: ${item.pillar}` : ""}` : null;
      }
      return null;
    },
    async saveBrief(id, orgId, b) {
      const { error } = await db
        .from("studio_jobs")
        .update({ status: "draft_ready", copy: b.copy, subject: b.subject, poster_line: b.poster_line || null, image_prompt: b.image_prompt, slides: b.slides, error_message: null })
        .eq("id", id)
        .eq("org_id", orgId);
      must(error, "save brief");
    },
    async saveProgress(id, orgId, patch) {
      const { error } = await db.from("studio_jobs").update(patch).eq("id", id).eq("org_id", orgId);
      must(error, "save progress");
    },
    async finish(id, orgId, p) {
      const { data: cur, error: e1 } = await db.from("studio_jobs").select("cost_credits").eq("id", id).eq("org_id", orgId).single();
      must(e1, "read studio cost");
      const patch: Record<string, unknown> = { status: p.status, error_message: p.error_message ?? null, cost_credits: (cur?.cost_credits ?? 0) + p.add_credits };
      if (p.outputs) patch.outputs = p.outputs;
      if (p.slides) patch.slides = p.slides;
      const { error } = await db.from("studio_jobs").update(patch).eq("id", id).eq("org_id", orgId);
      must(error, "finish studio job");
    },
    async fail(id, orgId, message) {
      const { error } = await db.from("studio_jobs").update({ status: "failed", error_message: message.slice(0, 1000) }).eq("id", id).eq("org_id", orgId).in("status", ["drafting", "generating"]);
      must(error, "fail studio job");
    },
    async logoKey(orgId, brandId) {
      const { data, error } = await db
        .from("media_assets")
        .select("path, brand_id")
        .eq("org_id", orgId)
        .eq("kind", "logo")
        .or(`brand_id.eq.${brandId},brand_id.is.null`)
        .order("created_at", { ascending: false })
        .limit(10);
      must(error, "find logo");
      const rows = data ?? [];
      return (rows.find((r) => r.brand_id === brandId) ?? rows[0])?.path ?? null;
    },
    async recordAsset(a) {
      const { error } = await db.from("media_assets").insert({
        org_id: a.orgId,
        brand_id: a.brandId,
        path: a.path,
        kind: "post-image",
        content_type: "image/jpeg",
        size_bytes: a.sizeBytes,
        width: a.width,
        height: a.height,
        created_by: a.userId,
      });
      must(error, "record media asset");
    },
  };
}
