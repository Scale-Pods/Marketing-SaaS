"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, ESTIMATED_CREDITS, INSIGHTS_DAYS, INSIGHTS_MIN_POSTS } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { createJob } from "@/lib/api/jobs";
import { assertBalance } from "@/lib/api/studio-jobs";

/**
 * "Refresh now": mark the brand's channels as due. The worker picks them up within a minute. The database
 * checks the permission again and limits how often each channel can be asked.
 */
export const refreshAnalyticsAction = withOrgAction(
  { feature: "analytics", level: "edit", input: z.object({ brandId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { data: brand, error: brandErr } = await ctx.supabase.from("brands").select("id").eq("id", input.brandId).eq("org_id", ctx.orgId).maybeSingle();
    if (brandErr) throw new AppError("INTERNAL_ERROR", "Could not check that brand. Please try again.", 500);
    if (!brand) throw new AppError("NOT_FOUND", "That brand was not found in this workspace.", 404);

    const { data, error } = await ctx.supabase.rpc("request_analytics_refresh", { p_brand: brand.id });
    if (error) {
      if (error.code === "42501") throw new AppError("FORBIDDEN", error.message, 403);
      if (error.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
      ctx.log.error("analytics refresh request failed", { error: error.message, code: error.code });
      throw new AppError("INTERNAL_ERROR", "Could not ask for new numbers. Please try again.", 500);
    }
    revalidatePath("/analytics");
    return { queued: data ?? 0 };
  },
);

/** Ask the AI for advice on the brand's recent posts. The worker reserves and settles the credits. */
export const generateInsightsAction = withOrgAction(
  { feature: "analytics", level: "edit", input: z.object({ brandId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { data: brand } = await ctx.supabase.from("brands").select("id").eq("id", input.brandId).eq("org_id", ctx.orgId).maybeSingle();
    if (!brand) throw new AppError("NOT_FOUND", "That brand was not found in this workspace.", 404);

    // Already being written: follow that one, so a second click is not a second charge.
    const { data: running } = await ctx.supabase
      .from("jobs")
      .select("id")
      .eq("org_id", ctx.orgId)
      .eq("brand_id", brand.id)
      .eq("kind", "analytics.insights")
      .in("status", ["queued", "running"])
      .gte("created_at", new Date(Date.now() - 15 * 60_000).toISOString())
      .limit(1);
    if (running?.[0]) return { jobId: running[0].id };

    const { count, error } = await ctx.supabase
      .from("post_analytics")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ctx.orgId)
      .eq("brand_id", brand.id)
      .gte("published_at", new Date(Date.now() - INSIGHTS_DAYS * 86_400_000).toISOString());
    if (error) throw new AppError("INTERNAL_ERROR", "Could not read your results. Please try again.", 500);
    if ((count ?? 0) < INSIGHTS_MIN_POSTS) {
      throw new AppError("VALIDATION_ERROR", `Advice needs at least ${INSIGHTS_MIN_POSTS} posts with results from the last ${INSIGHTS_DAYS} days.`, 400);
    }
    await assertBalance(ctx, ESTIMATED_CREDITS["analytics.insights"] ?? 1);
    const { jobId } = await createJob(ctx, { kind: "analytics.insights", brandId: brand.id, input: {} });
    return { jobId };
  },
);
