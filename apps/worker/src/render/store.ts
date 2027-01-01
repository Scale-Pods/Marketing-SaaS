import type { SupabaseClient } from "@supabase/supabase-js";
import type { BrandContext, PlatformVersion, StudioPlatformId } from "@growth-os/shared";
import type { StudioJob } from "@growth-os/db";
import { createRequest, type CreateRequest } from "../create/request";
import { supabaseStudioStore } from "../studio/store";

export interface CarouselRow {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: "drafting" | "draft_ready" | "rendering" | "done" | "failed";
  source_kind: "topic" | "trend" | "strategy";
  source_ref: { signal_id?: string; strategy_id?: string; calendar_index?: number };
  plan_post_id: string | null;
  topic: string;
  platform: StudioPlatformId;
  /** The other platforms it is made for. */
  versions: PlatformVersion[];
  aspect_ratio: "4:5" | "1:1";
  slide_count: number;
  outline: unknown[];
  exports: string[];
  created_by: string | null;
}

export interface CarouselOutputs {
  slides: { idx: number; png_path: string; thumb_path: string; mp4_path?: string }[];
  pdf_path?: string;
}

/** Storage for the carousel handlers. Service role, and every query is filtered by org. */
export interface CarouselStore {
  getByJob(jobId: string, orgId: string): Promise<CarouselRow | null>;
  get(id: string, orgId: string): Promise<CarouselRow | null>;
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  sourceText(c: CarouselRow): Promise<string | null>;
  /** What was asked for on the Create screen, when it came from there. */
  request(c: CarouselRow): Promise<CreateRequest | null>;
  logoKey(orgId: string, brandId: string): Promise<string | null>;
  saveOutline(id: string, orgId: string, outline: unknown[], copy: { body?: string; hashtags?: string[] }, versions: PlatformVersion[]): Promise<void>;
  progress(id: string, orgId: string, p: { done: number; total: number; stage: string }): Promise<void>;
  finish(id: string, orgId: string, outputs: CarouselOutputs): Promise<void>;
  fail(id: string, orgId: string, message: string): Promise<void>;
}

const COLS = "id, org_id, brand_id, job_id, status, source_kind, source_ref, plan_post_id, topic, platform, versions, aspect_ratio, slide_count, outline, exports, created_by";

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabaseCarouselStore(db: SupabaseClient): CarouselStore {
  const studio = supabaseStudioStore(db);
  return {
    async getByJob(jobId, orgId) {
      const { data, error } = await db.from("carousel_jobs").select(COLS).eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      must(error, "load carousel");
      return (data as CarouselRow | null) ?? null;
    },
    async get(id, orgId) {
      const { data, error } = await db.from("carousel_jobs").select(COLS).eq("id", id).eq("org_id", orgId).maybeSingle();
      must(error, "load carousel");
      return (data as CarouselRow | null) ?? null;
    },
    loadBrandContext: (o, b) => studio.loadBrandContext(o, b),
    // The studio's lookup only reads org_id, brand_id, source_ref and plan_post_id, which a carousel row has too.
    sourceText: (c) => studio.sourceText(c as unknown as StudioJob),
    request: (c) => createRequest(db, c.org_id, "carousel_job_id", c.id),
    logoKey: (o, b) => studio.logoKey(o, b),
    async saveOutline(id, orgId, outline, copy, versions) {
      const { error } = await db.from("carousel_jobs").update({ status: "draft_ready", outline, copy, versions, error_message: null }).eq("id", id).eq("org_id", orgId).eq("status", "drafting");
      must(error, "save outline");
    },
    async progress(id, orgId, p) {
      const { error } = await db.from("carousel_jobs").update({ progress: p }).eq("id", id).eq("org_id", orgId);
      must(error, "save progress");
    },
    async finish(id, orgId, outputs) {
      const { error } = await db
        .from("carousel_jobs")
        .update({ status: "done", outputs, error_message: null, progress: { done: outputs.slides.length, total: outputs.slides.length, stage: "done" } })
        .eq("id", id)
        .eq("org_id", orgId);
      must(error, "finish carousel");
    },
    async fail(id, orgId, message) {
      const { error } = await db.from("carousel_jobs").update({ status: "failed", error_message: message.slice(0, 1000) }).eq("id", id).eq("org_id", orgId).in("status", ["drafting", "rendering"]);
      must(error, "fail carousel");
    },
  };
}
