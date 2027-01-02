import type { SupabaseClient } from "@supabase/supabase-js";
import type { BrandContext, OwnLook, PlatformVersion, PostDesign } from "@growth-os/shared";
import type { StudioCopy, StudioJob, StudioOutput, StudioSlide } from "@growth-os/db";
import { createRequest, type CreateRequest } from "../create/request";
import { supabaseResearchStore } from "../research/store";

export interface StudioLook {
  id: string;
  label: string;
  direction: string;
  avoid: string;
  renders_text: boolean;
  brand_colours: boolean;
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
  /** What was asked for on the Create screen, when it came from there. */
  request(s: StudioJob): Promise<CreateRequest | null>;
  saveBrief(id: string, orgId: string, b: { copy: StudioCopy; subject: string; poster_line: string; image_prompt: string; slides: StudioSlide[]; versions: PlatformVersion[]; look: OwnLook; design?: PostDesign }): Promise<void>;
  saveProgress(id: string, orgId: string, patch: { outputs?: StudioOutput[]; slides?: StudioSlide[] }): Promise<void>;
  finish(id: string, orgId: string, patch: { status: "done" | "failed"; outputs?: StudioOutput[]; slides?: StudioSlide[]; error_message?: string | null; add_credits: number; unsaved?: boolean }): Promise<void>;
  fail(id: string, orgId: string, message: string): Promise<void>;
  /** A readable note on a studio row without changing its status (e.g. a batch step that could not be chained). */
  note(id: string, orgId: string, message: string): Promise<void>;
  /** The newest uploaded logo for this brand (or the workspace), as a storage key. */
  logoKey(orgId: string, brandId: string): Promise<string | null>;
  recordAsset(a: { orgId: string; brandId: string; path: string; sizeBytes: number; width: number; height: number; userId: string | null }): Promise<void>;
}

/**
 * The next step of a batch item. Each step is its own job (own credit reservation, own rescue), started by the
 * worker on the same path the app uses. Video is never chained.
 */
export interface StudioChain {
  /** Start the picture job for a batch item whose brief is ready. Throws with a readable message when refused. */
  startGenerate(s: StudioJob): Promise<void>;
  /** Save a finished batch item as a ready content item. */
  autoSave(studioJobId: string): Promise<void>;
}

export function supabaseStudioChain(db: SupabaseClient, send: (queue: string, jobId: string) => Promise<void>): StudioChain {
  return {
    async startGenerate(s) {
      const { data, error } = await db.rpc("start_studio_job", { p_kind: "studio.generate", p_org: s.org_id, p_brand: s.brand_id, p_user: s.created_by, p_input: { studio_job_id: s.id } });
      const jobId = (data as { job_id: string }[] | null)?.[0]?.job_id;
      if (error || !jobId) throw new Error(error?.code === "P0001" ? error.message : "The picture could not be started.");
      try {
        await send("ai.image", jobId);
      } catch {
        const message = "The job queue was not reachable, so the picture was not started. Nothing was charged. Press Make the pictures to try again.";
        await db.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", jobId);
        await db.from("studio_jobs").update({ status: "failed", error_message: message }).eq("id", s.id).eq("job_id", jobId);
        throw new Error(message);
      }
    },
    async autoSave(studioJobId) {
      const { error } = await db.rpc("auto_save_studio", { p_studio: studioJobId });
      if (error) throw new Error(error.code === "P0001" ? error.message : "The post could not be saved to content.");
    },
  };
}

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

const plannedText = (p: { title?: string | null; hook?: string | null; pillar?: string | null }) =>
  `Planned post: ${p.title ?? ""}${p.hook ? `\nHook idea: ${p.hook}` : ""}${p.pillar ? `\nContent pillar: ${p.pillar}` : ""}`;

/** A trend or a planned post in words, read inside one workspace and brand. Null when it is gone. */
export async function describeSource(db: SupabaseClient, orgId: string, brandId: string, ref: { signal_id?: string; strategy_id?: string; calendar_index?: number; plan_post_id?: string | null }): Promise<string | null> {
  if (ref.signal_id) {
    const { data } = await db.from("trend_signals").select("source, topic, relevance_reason").eq("id", ref.signal_id).eq("org_id", orgId).eq("brand_id", brandId).maybeSingle();
    return data ? `Trend from ${data.source}: ${data.topic}${data.relevance_reason ? `\nWhy it matters: ${data.relevance_reason}` : ""}` : null;
  }
  if (ref.plan_post_id) {
    const { data, error } = await db.from("plan_posts").select("title, hook, pillar").eq("id", ref.plan_post_id).eq("org_id", orgId).eq("brand_id", brandId).maybeSingle();
    must(error, "load planned post");
    return data ? plannedText(data) : null;
  }
  if (ref.strategy_id) {
    const { data } = await db.from("strategies").select("content_calendar").eq("id", ref.strategy_id).eq("org_id", orgId).eq("brand_id", brandId).maybeSingle();
    const item = (data?.content_calendar as { title?: string; hook?: string; pillar?: string }[] | undefined)?.[ref.calendar_index ?? 0];
    return item ? plannedText(item) : null;
  }
  return null;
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
      const { data, error } = await db.from("style_presets").select("style_key, label, direction, avoid, renders_text, brand_colours").eq("org_id", orgId).eq("style_key", key).eq("enabled", true).maybeSingle();
      must(error, "load workspace look");
      return data ? { id: data.style_key, label: data.label, direction: data.direction, avoid: data.avoid, renders_text: data.renders_text, brand_colours: data.brand_colours } : null;
    },
    sourceText: (s) => describeSource(db, s.org_id, s.brand_id, { ...s.source_ref, plan_post_id: s.plan_post_id }),
    request: (s) => createRequest(db, s.org_id, "studio_job_id", s.id),
    async saveBrief(id, orgId, b) {
      const { error } = await db
        .from("studio_jobs")
        .update({ status: "draft_ready", copy: b.copy, subject: b.subject, poster_line: b.poster_line || null, image_prompt: b.image_prompt, slides: b.slides, versions: b.versions, look: b.look, ...(b.design && { design: b.design }), error_message: null })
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
      if (p.unsaved) patch.unsaved = true;
      const { error } = await db.from("studio_jobs").update(patch).eq("id", id).eq("org_id", orgId);
      must(error, "finish studio job");
    },
    async fail(id, orgId, message) {
      const { error } = await db.from("studio_jobs").update({ status: "failed", error_message: message.slice(0, 1000) }).eq("id", id).eq("org_id", orgId).in("status", ["drafting", "generating"]);
      must(error, "fail studio job");
    },
    async note(id, orgId, message) {
      const { error } = await db.from("studio_jobs").update({ error_message: message.slice(0, 1000) }).eq("id", id).eq("org_id", orgId);
      must(error, "note on studio job");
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
