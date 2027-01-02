"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, planPostView, type PlannedPost, creditsText } from "@growth-os/shared";
import type { CalendarItem, Json } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { assertLook } from "@/lib/api/studio-jobs";
import { refuseIfAiPaused } from "@/lib/api/jobs";
import { loadPlanRun, planRunOffer } from "@/lib/plan-run";
import { loadPlanWork } from "@/lib/plan-work";
import { enqueueJob } from "@/lib/server-only/queue";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

// Making a plan's posts with one click. It spends credits in the studios, so it needs what the studios need.
const OPTS = { feature: "studio", level: "full" } as const;
const uuid = z.string().uuid();

/** Start the first steps now instead of waiting for the worker's next minute. What cannot be queued is picked up by the worker. */
async function kick(ctx: OrgContext, runId: string): Promise<void> {
  const { data, error } = await createAdminClient().rpc("plan_run_next", { p_run: runId });
  if (error) {
    ctx.log.warn("could not start the first plan steps", { run_id: runId, error: error.message });
    return;
  }
  for (const j of data ?? []) {
    await enqueueJob(j.kind, j.job_id).catch((e: unknown) => ctx.log.warn("a plan step was not queued, the worker tries again", { job_id: j.job_id, error: e instanceof Error ? e.message : String(e) }));
  }
}

const readable = (error: { code?: string; message: string }, ctx: OrgContext, what: string): AppError => {
  if (error.code === "P0001") return new AppError("VALIDATION_ERROR", error.message, 400);
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  ctx.log.error(what, { error: error.message });
  return new AppError("INTERNAL_ERROR", "Could not start this. Nothing was charged. Please try again.", 500);
};

/**
 * Make every post of an approved plan that nobody has started, each on its day. With `approve` the plan is approved first,
 * by the same rules as the Approve button. With `agreed`, what a card showed: refused when the plan or the price has changed since. With `retry` only the named posts, which failed before, are tried again.
 */
export const makePlanPostsAction = withOrgAction(
  {
    ...OPTS,
    input: z.object({ strategyId: uuid, styleId: z.string().regex(/^[a-z0-9-]{1,60}$/), model: z.string().max(80), approve: z.boolean().optional(), retry: z.array(uuid).min(1).max(60).optional(), agreed: z.object({ posts: z.number().int(), credits: z.number().int() }).strict().optional() }).strict(),
  },
  async (ctx, i) => {
    await assertLook(ctx, i.styleId);
    await refuseIfAiPaused(ctx);
    // RLS: only a plan of the caller's own workspace is visible here.
    const { data: s } = await ctx.supabase.from("strategies").select("id, brand_id, status, content_calendar").eq("id", i.strategyId).eq("org_id", ctx.orgId).maybeSingle();
    if (!s) throw new AppError("NOT_FOUND", "That plan was not found.", 404);

    const posts = (s.content_calendar ?? []) as CalendarItem[];
    const today = new Date().toISOString().slice(0, 10);
    const [work, run] = await Promise.all([loadPlanWork(posts.map((p) => p.id).join()), loadPlanRun(s.id)]);
    const byId = new Map(posts.map((p) => [p.id, p as PlannedPost]));
    const failed = new Set((run?.posts ?? []).filter((p) => p.state === "failed").map((p) => p.plan_post_id));
    const retry = i.retry && new Set(i.retry.filter((id) => failed.has(id)));
    const offer = await planRunOffer({ brandId: s.brand_id, posts, stateOf: (id) => planPostView(byId.get(id)!, work.get(id), today).state, run, today, retry });
    const model = offer?.models.find((m) => m.id === i.model);
    if (!offer || !model) throw new AppError("VALIDATION_ERROR", "That picture model cannot be used for this plan. Choose another.", 400);
    if (offer.picks.length === 0) throw new AppError("VALIDATION_ERROR", offer.skipped[0] ? `Nothing can be made: ${offer.skipped[0].reason}` : "There is nothing left to make in this plan.", 400);
    if (i.agreed && (offer.picks.length !== i.agreed.posts || model.credits.reduce((a, b) => a + b, 0) > i.agreed.credits)) {
      throw new AppError("VALIDATION_ERROR", "The plan or its price has changed since this card was shown. Ask again for a new one.", 409);
    }
    if (offer.balance < model.credits[0]!) throw new AppError("INSUFFICIENT_CREDITS", `The first post needs about ${creditsText(model.credits[0]!)} and you have ${creditsText(offer.balance)}. Add credits or wait for your monthly refill.`, 402);

    if (i.approve && s.status !== "approved") {
      const { error } = await ctx.supabase.rpc("approve_strategy", { p_strategy: s.id });
      if (error) throw readable(error, ctx, "could not approve the plan");
    }
    const { data: runId, error } = await createAdminClient().rpc("start_plan_run", {
      p_org: ctx.orgId,
      p_strategy: s.id,
      p_user: ctx.user.id,
      p_style: i.styleId,
      p_model: model.id,
      p_posts: offer.picks.map((p, n) => ({ id: p.id, kind: p.kind, platform: p.platform, aspect_ratio: p.aspectRatio, make_on: p.makeOn, credits: model.credits[n]! })) as Json,
    });
    if (error || !runId) throw readable(error ?? { message: "no run" }, ctx, "could not start the plan run");
    await kick(ctx, runId);
    revalidatePath("/strategy", "layout");
    return { posts: offer.picks.length };
  },
);

/** Stop making more posts, or carry on where it stopped. A step that is already running is finished either way. */
export const setPlanRunAction = withOrgAction({ ...OPTS, input: z.object({ strategyId: uuid, running: z.boolean() }).strict() }, async (ctx, i) => {
  if (i.running) await refuseIfAiPaused(ctx);
  const { data: runId, error } = await createAdminClient().rpc("set_plan_run", { p_org: ctx.orgId, p_strategy: i.strategyId, p_user: ctx.user.id, p_running: i.running });
  if (error) throw readable(error, ctx, "could not change the plan run");
  if (!runId) throw new AppError("VALIDATION_ERROR", i.running ? "This was already carried on." : "This had already stopped.", 409);
  if (i.running) await kick(ctx, runId);
  revalidatePath("/strategy", "layout");
  return { running: i.running };
});
