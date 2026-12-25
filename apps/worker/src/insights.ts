import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, INSIGHTS_DAYS, INSIGHTS_MIN_POSTS, type BrandContext, type InsightsContent } from "@growth-os/shared";
import { INSIGHTS_MAX_OUTPUT_TOKENS, INSIGHTS_MAX_POSTS, buildInsightsPrompt, generateJson, toInsights, type GatewayDeps, type InsightPost } from "@growth-os/ai";
import type { Handler, Logger } from "./runner";
import { supabaseResearchStore } from "./research/store";

/** What the insights job needs from storage. The real one uses the service role and always filters by org. */
export interface InsightsStore {
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  /** Whether this job already saved its result, if it was delivered twice. */
  savedByJob(jobId: string, orgId: string): Promise<boolean>;
  /** This brand's published posts with results since then, newest first. */
  posts(orgId: string, brandId: string, since: string, limit: number): Promise<InsightPost[]>;
  save(row: { orgId: string; brandId: string; jobId: string; userId: string | null; analyzed: number; from: string; to: string; content: InsightsContent }): Promise<void>;
}

export function supabaseInsightsStore(db: SupabaseClient): InsightsStore {
  const research = supabaseResearchStore(db);
  return {
    loadBrandContext: (orgId, brandId) => research.loadBrandContext(orgId, brandId),
    async savedByJob(jobId, orgId) {
      const { data, error } = await db.from("analytics_insights").select("id").eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      if (error) throw new Error(`find insights: ${error.message}`);
      return Boolean(data);
    },
    async posts(orgId, brandId, since, limit) {
      const { data, error } = await db
        .from("post_analytics")
        .select("scheduled_post_id, platform, published_at, engagement, likes, comments, shares, saves, video_views, impressions, reach")
        .eq("org_id", orgId)
        .eq("brand_id", brandId)
        .gte("published_at", since)
        .order("published_at", { ascending: false })
        .limit(limit);
      if (error) throw new Error(`read results: ${error.message}`);
      const rows = (data ?? []) as { scheduled_post_id: string; platform: string; published_at: string; engagement: number; likes: number | null; comments: number | null; shares: number | null; saves: number | null; video_views: number | null; impressions: number | null; reach: number | null }[];
      const { data: sent, error: sentError } = rows.length
        ? await db.from("scheduled_posts").select("id, caption").eq("org_id", orgId).in("id", rows.map((r) => r.scheduled_post_id))
        : { data: [], error: null };
      if (sentError) throw new Error(`read posts: ${sentError.message}`);
      const captions = new Map((sent ?? []).map((p) => [(p as { id: string }).id, (p as { caption: string | null }).caption ?? ""]));
      return rows.map((r) => ({
        platform: r.platform,
        publishedAt: new Date(r.published_at).toISOString(),
        caption: captions.get(r.scheduled_post_id) ?? "",
        engagement: Number(r.engagement),
        likes: r.likes,
        comments: r.comments,
        shares: r.shares,
        saves: r.saves,
        views: r.video_views ?? r.impressions ?? r.reach,
      }));
    },
    async save(row) {
      const { error } = await db.from("analytics_insights").insert({
        org_id: row.orgId,
        brand_id: row.brandId,
        job_id: row.jobId,
        created_by: row.userId,
        posts_analyzed: row.analyzed,
        period_from: row.from,
        period_to: row.to,
        content: row.content,
      });
      // A second delivery of the same job finds its result already there.
      if (error && error.code !== "23505") throw new Error(`save insights: ${error.message}`);
    },
  };
}

/**
 * analytics.insights: the AI's advice on a brand's recent posts (credits reserved, settled and recorded by the gateway).
 * The numbers on the screen, best time and best posts, are worked out without it.
 */
export function analyticsInsightsHandler(d: { store: InsightsStore; gateway: GatewayDeps; model: string; log: Logger }): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    if (await d.store.savedByJob(job.id, job.org_id)) return { output: {} };

    const to = new Date();
    const from = new Date(to.getTime() - INSIGHTS_DAYS * 86_400_000).toISOString();
    const posts = await d.store.posts(job.org_id, job.brand_id, from, INSIGHTS_MAX_POSTS);
    if (posts.length < INSIGHTS_MIN_POSTS) {
      throw new AppError("VALIDATION_ERROR", `Advice needs at least ${INSIGHTS_MIN_POSTS} posts with results from the last ${INSIGHTS_DAYS} days. There are ${posts.length}. Nothing was charged.`, 400);
    }

    await heartbeat({ percent: 20, label: "Reading your results" });
    const prompt = buildInsightsPrompt(await d.store.loadBrandContext(job.org_id, job.brand_id), posts);
    const res = await generateJson(d.gateway, {
      orgId: job.org_id,
      userId: job.created_by,
      jobId: job.id,
      model: d.model,
      system: prompt.system,
      user: prompt.user,
      maxOutputTokens: INSIGHTS_MAX_OUTPUT_TOKENS,
      validate: toInsights,
    });
    await d.store.save({ orgId: job.org_id, brandId: job.brand_id, jobId: job.id, userId: job.created_by, analyzed: posts.length, from, to: to.toISOString(), content: res.data });
    d.log.info("analytics insights written", { org_id: job.org_id, job_id: job.id, posts: posts.length });
    return { output: {}, costCredits: res.credits };
  };
}
