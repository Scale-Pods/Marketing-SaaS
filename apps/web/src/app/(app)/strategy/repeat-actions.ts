"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AI_CHOICE_IDS, AppError, PLAN_REPEAT_MAX_LIMIT, STRATEGY_GOAL_IDS, firstStartProblem, repeatPrice, creditsText } from "@growth-os/shared";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { pickedAi } from "@/lib/api/ai-options";
import { refuseIfAiPaused } from "@/lib/api/jobs";
import { repeatTrends } from "@/lib/plan-repeat";
import { enqueueJob } from "@/lib/server-only/queue";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

// The next plan made by itself. It spends credits while nobody is looking, so only owners and admins change it. The database
// checks that again.
const OPTS = { feature: "strategy", level: "edit" } as const;
const uuid = z.string().uuid();

function ownersOnly(ctx: OrgContext) {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only an owner or admin can change this, because it spends credits by itself.", 403);
}

const readable = (error: { code?: string; message: string }, ctx: OrgContext): AppError => {
  if (error.code === "P0001") return new AppError("VALIDATION_ERROR", error.message, 400);
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  ctx.log.error("could not change the plan repeat", { error: error.message });
  return new AppError("INTERNAL_ERROR", "Could not save this. Nothing was charged. Please try again.", 500);
};

export const savePlanRepeatAction = withOrgAction(
  {
    ...OPTS,
    input: z
      .object({
        brandId: uuid,
        scope: z.enum(["week", "month"]),
        firstStart: z.string().max(10),
        goal: z.enum(STRATEGY_GOAL_IDS).optional(),
        goalTarget: z.number().int().min(1).max(999_999_999).optional(),
        ai: z.enum(AI_CHOICE_IDS),
        freshTrends: z.boolean(),
        monthlyLimit: z.number().int().min(1).max(PLAN_REPEAT_MAX_LIMIT),
      })
      .strict(),
  },
  async (ctx, i) => {
    ownersOnly(ctx);
    const problem = firstStartProblem(i.firstStart, new Date().toISOString().slice(0, 10));
    if (problem) throw new AppError("VALIDATION_ERROR", problem, 400);
    const [plan, trends] = await Promise.all([pickedAi(ctx.supabase, "strategy", i.ai, { scope: i.scope }), i.freshTrends ? repeatTrends(i.brandId) : null]);
    if (i.freshTrends && !trends) throw new AppError("VALIDATION_ERROR", "Fresh trends need an Intelligence report first: it has the topics to search for.", 400);
    const price = repeatPrice(plan, trends?.credits ?? 0);
    if (i.monthlyLimit < price.most) throw new AppError("VALIDATION_ERROR", `One plan can take up to ${creditsText(price.most)}, so the monthly limit has to be at least ${price.most}.`, 400);

    const { data, error } = await createAdminClient().rpc("set_plan_repeat", {
      p_org: ctx.orgId,
      p_brand: i.brandId,
      p_user: ctx.user.id,
      p_settings: {
        scope: i.scope,
        first_start: i.firstStart,
        goal: i.goal ?? "",
        goal_target: i.goal ? (i.goalTarget ?? null) : null,
        ai: i.ai,
        fresh_trends: i.freshTrends,
        trend_sources: trends?.sources ?? [],
        plan_credits: plan.most,
        trend_credits: trends?.credits ?? 0,
        monthly_limit: i.monthlyLimit,
      },
    });
    if (error || !data) throw readable(error ?? { message: "no row" }, ctx);
    revalidatePath("/strategy", "layout");
    return { id: data };
  },
);

export const stopPlanRepeatAction = withOrgAction({ ...OPTS, input: z.object({ brandId: uuid }).strict() }, async (ctx, i) => {
  ownersOnly(ctx);
  const { error } = await createAdminClient().rpc("set_plan_repeat", { p_org: ctx.orgId, p_brand: i.brandId, p_user: ctx.user.id, p_settings: null });
  if (error) throw readable(error, ctx);
  revalidatePath("/strategy", "layout");
  return { on: false };
});

/** Make the next plan now instead of three days before it starts. */
export const makeNextPlanNowAction = withOrgAction({ ...OPTS, input: z.object({ brandId: uuid }).strict() }, async (ctx, i) => {
  ownersOnly(ctx);
  await refuseIfAiPaused(ctx);
  const admin = createAdminClient();
  const { data: id, error } = await admin.rpc("make_next_plan_now", { p_org: ctx.orgId, p_brand: i.brandId, p_user: ctx.user.id });
  if (error) throw readable(error, ctx);
  if (!id) throw new AppError("VALIDATION_ERROR", "One is being made already, or this was turned off.", 409);
  // Start at once instead of at the worker's next minute. What cannot be queued is picked up by the worker.
  const next = await admin.rpc("plan_repeat_next", { p_repeat: id });
  if (next.error) ctx.log.warn("could not start the next plan at once", { error: next.error.message });
  for (const j of next.data ?? []) {
    await enqueueJob(j.kind, j.job_id).catch((e: unknown) => ctx.log.warn("the next plan was not queued, the worker tries again", { job_id: j.job_id, error: e instanceof Error ? e.message : String(e) }));
  }
  revalidatePath("/strategy", "layout");
  const { data: run } = await admin.from("plan_repeat_runs").select("state, message").eq("org_id", ctx.orgId).eq("repeat_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (run?.state === "skipped" || run?.state === "failed") throw new AppError("VALIDATION_ERROR", run.message ?? "The plan was not made.", 400);
  return { started: true };
});
