"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AI_CHOICE_IDS, AppError, PLAN_REPEAT_MAX_AHEAD_DAYS, STRATEGY_GOAL_IDS, addDays, creditsText } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { refuseIfAiPaused } from "@/lib/api/jobs";
import { planBuildOffer } from "@/lib/plan-build";
import { enqueueJob } from "@/lib/server-only/queue";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

const uuid = z.string().uuid();

/** A report (when there is none), a trend scan and a plan, one after the other. The finished plan waits for approval. */
export const startPlanBuildAction = withOrgAction(
  {
    feature: "strategy",
    level: "edit",
    input: z
      .object({
        brandId: uuid,
        scope: z.enum(["day", "week", "month"]),
        startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        goal: z.enum(STRATEGY_GOAL_IDS).optional(),
        goalTarget: z.number().int().min(1).max(999_999_999).optional(),
        ai: z.enum(AI_CHOICE_IDS),
        only: z.enum(["report", "trends"]).optional(),
        /** The most it may take, as the person was shown. */
        agreedMost: z.number().int().min(1),
      })
      .strict(),
  },
  async (ctx, i) => {
    await refuseIfAiPaused(ctx);
    const today = new Date().toISOString().slice(0, 10);
    if (i.startsOn < addDays(today, -1) || i.startsOn > addDays(today, PLAN_REPEAT_MAX_AHEAD_DAYS)) throw new AppError("VALIDATION_ERROR", `The plan has to start within the next ${PLAN_REPEAT_MAX_AHEAD_DAYS} days.`, 400);
    // RLS: only the caller's own workspace is visible here.
    const { data: profile } = await ctx.supabase.from("brand_profiles").select("description, website_url, products_services").eq("org_id", ctx.orgId).eq("brand_id", i.brandId).maybeSingle();
    if (!profile || !(profile.description || profile.website_url || profile.products_services)) throw new AppError("VALIDATION_ERROR", "Save the business details first: everything is written from them.", 400);

    const offer = await planBuildOffer({ brandId: i.brandId, scope: i.scope, ai: i.ai, only: i.only });
    if (offer.most > i.agreedMost) throw new AppError("VALIDATION_ERROR", "The price has changed since this was shown. Ask again for the new one.", 409);
    if (offer.balance < offer.most) throw new AppError("INSUFFICIENT_CREDITS", `This can take up to ${creditsText(offer.most)} and you have ${creditsText(offer.balance)}. Add credits, or choose a cheaper AI.`, 402);

    const admin = createAdminClient();
    const { data: id, error } = await admin.rpc("start_plan_build", {
      p_org: ctx.orgId,
      p_brand: i.brandId,
      p_user: ctx.user.id,
      p_settings: { report: offer.report, trends: offer.trends, plan: offer.plan, scope: i.scope, starts_on: i.startsOn, goal: i.goal ?? "", goal_target: i.goal ? (i.goalTarget ?? null) : null, ai: i.ai, trend_sources: offer.sources },
    });
    if (error || !id) {
      if (error?.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
      ctx.log.error("could not start the plan build", { error: error?.message });
      throw new AppError("INTERNAL_ERROR", "Could not start this. Nothing was charged. Please try again.", 500);
    }
    // Start at once. What cannot be queued now is handed over again by the worker.
    const next = await admin.rpc("plan_build_next", { p_build: id });
    if (next.error) ctx.log.warn("could not start the plan build at once", { error: next.error.message });
    for (const j of next.data ?? []) {
      await enqueueJob(j.kind, j.job_id).catch((e: unknown) => ctx.log.warn("the plan build was not queued, the worker tries again", { job_id: j.job_id, error: e instanceof Error ? e.message : String(e) }));
    }
    revalidatePath("/strategy", "layout");
    revalidatePath("/intelligence");
    revalidatePath("/trends");
    return { buildId: id };
  },
);
