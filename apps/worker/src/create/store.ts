import type { SupabaseClient } from "@supabase/supabase-js";
import { OWN_LOOK_ID, getStudioStyle, type BrandContext, type CreateIdea, type CreateQuestion, type OwnLook } from "@growth-os/shared";
import type { BrandMemory } from "@growth-os/ai";
import type { CreateDraft } from "@growth-os/db";
import { brandMemory, rememberIn, type Remember } from "../memory";
import { supabaseResearchStore } from "../research/store";
import { describeSource } from "../studio/store";
import { trendTopic } from "./request";

/** Storage for the ideas step. Service role, and every query is filtered by org. */
export interface CreateStore {
  getByJob(jobId: string, orgId: string): Promise<CreateDraft | null>;
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  /** The trend, planned post or earlier post it came from, in words. */
  sourceText(d: CreateDraft): Promise<string | null>;
  trendTopic(d: CreateDraft): Promise<string | null>;
  /** Titles of the brand's latest posts. */
  recent(orgId: string, brandId: string): Promise<string[]>;
  /** How pictures looked that this brand approved. */
  pastLooks(orgId: string, brandId: string): Promise<string[]>;
  /** What their own history says they like. */
  memory(orgId: string, brandId: string): Promise<BrandMemory>;
  /** Keeps what they said about ideas, for later posts. */
  remember: Remember;
  save(id: string, orgId: string, r: { ideas: CreateIdea[]; question: CreateQuestion | null; material: string | null }): Promise<void>;
  /** Ideas that were there before stay on the screen. */
  fail(d: CreateDraft, message: string): Promise<void>;
}

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabaseCreateStore(db: SupabaseClient): CreateStore {
  const research = supabaseResearchStore(db);
  return {
    async getByJob(jobId, orgId) {
      const { data, error } = await db.from("create_drafts").select("*").eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      must(error, "load create draft");
      return (data as CreateDraft | null) ?? null;
    },
    loadBrandContext: (o, b) => research.loadBrandContext(o, b),
    memory: (o, b) => brandMemory(db, o, b),
    remember: rememberIn(db),
    async sourceText(d) {
      if (d.source_post_id) {
        const { data, error } = await db.from("scheduled_posts").select("platform, caption").eq("id", d.source_post_id).eq("org_id", d.org_id).eq("brand_id", d.brand_id).maybeSingle();
        must(error, "load earlier post");
        return data ? `An earlier post of theirs on ${data.platform} that did well. Build on what made it work, and do not repeat it:\n${data.caption ?? ""}` : null;
      }
      if (d.plan_post_id) {
        const { data, error } = await db.from("plan_posts").select("title, hook, pillar, content_type").eq("id", d.plan_post_id).eq("org_id", d.org_id).eq("brand_id", d.brand_id).maybeSingle();
        must(error, "load planned post");
        return data ? ["A post from their own plan.", `Title: ${data.title}`, data.content_type && `Planned as: ${data.content_type}`, data.hook && `Angle: ${data.hook}`, data.pillar && `Theme: ${data.pillar}`].filter(Boolean).join("\n") : null;
      }
      return describeSource(db, d.org_id, d.brand_id, { signal_id: d.signal_id ?? undefined });
    },
    trendTopic: (d) => trendTopic(db, d.org_id, d.signal_id),
    async recent(orgId, brandId) {
      const { data, error } = await db.from("content_items").select("title").eq("org_id", orgId).eq("brand_id", brandId).is("version_of", null).neq("status", "archived").order("created_at", { ascending: false }).limit(12);
      must(error, "load latest posts");
      return (data ?? []).flatMap((x) => (x.title ? [x.title as string] : []));
    },
    async pastLooks(orgId, brandId) {
      const { data, error } = await db.from("content_items").select("studio_job_id").eq("org_id", orgId).eq("brand_id", brandId).in("status", ["approved", "scheduled", "published"]).not("studio_job_id", "is", null).is("version_of", null)
        .order("created_at", { ascending: false }).limit(6);
      must(error, "load approved posts");
      const ids = (data ?? []).map((x) => x.studio_job_id as string);
      if (ids.length === 0) return [];
      const { data: jobs, error: e2 } = await db.from("studio_jobs").select("style_id, look").eq("org_id", orgId).in("id", ids);
      must(e2, "load approved looks");
      const looks = (jobs ?? []).map((j) => (j.style_id === OWN_LOOK_ID ? (j.look as OwnLook | null)?.direction : getStudioStyle(j.style_id as string)?.label) ?? "");
      return [...new Set(looks.filter(Boolean))].slice(0, 3);
    },
    async save(id, orgId, r) {
      const { error } = await db.from("create_drafts").update({ status: "ready", ideas: r.ideas, question: r.question, material: r.material, error_message: null }).eq("id", id).eq("org_id", orgId).eq("status", "thinking");
      must(error, "save ideas");
    },
    async fail(d, message) {
      const { error } = await db.from("create_drafts").update({ status: d.ideas.length > 0 ? "ready" : "failed", error_message: message.slice(0, 1000) }).eq("id", d.id).eq("org_id", d.org_id).eq("status", "thinking");
      must(error, "fail ideas");
    },
  };
}
