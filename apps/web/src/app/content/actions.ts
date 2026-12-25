"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, BATCH_CAROUSEL_SLIDES, BATCH_MODES, ESTIMATED_CREDITS, selectBatchItems, type BatchItem, type CalendarItemLike } from "@growth-os/shared";
import { DEFAULT_IMAGE_MODEL } from "@growth-os/ai";
import type { Json } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { enqueueJob } from "@/lib/server-only/queue";
import { assertBalance, assertImageModel, assertLook, estimateStudioImages } from "@/lib/api/studio-jobs";
import { refuseIfAiPaused } from "@/lib/api/jobs";

// The content engine. `view` sees the preview and price, `full` starts a batch (it spends credits).
const FEATURE = "content_factory";
const uuid = z.string().uuid();

/** The customer's calendar date (YYYY-MM-DD), within a day of the server's, so a wrong clock cannot pick another week. */
const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => Math.abs(Date.parse(`${d}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) <= 86_400_000, "Date is out of range");

const batchInput = z
  .object({
    brandId: uuid,
    styleId: z.string().regex(/^[a-z0-9-]{1,60}$/, "Unknown look"),
    mode: z.enum(BATCH_MODES).default("images"),
    model: z.string().max(80).optional(),
    /** Exactly these calendar rows (ticked by the customer). Without it: the next 7 days of the calendar. */
    indexes: z.array(z.number().int().min(0).max(199)).max(50).optional(),
    today: localDate.optional(),
  })
  .strict();
type BatchInput = z.infer<typeof batchInput>;

interface Plan {
  strategyId: string;
  model: string;
  items: (BatchItem & { credits: number })[];
  skipped: { calendarIndex: number; title: string; reason: string }[];
  totalCredits: number;
}

/** Work out exactly what a batch would make and what it costs. Used by the preview AND the start, so they agree. */
async function plan(ctx: OrgContext, i: BatchInput): Promise<Plan> {
  await assertLook(ctx, i.styleId);
  const model = i.model ?? DEFAULT_IMAGE_MODEL;

  // RLS: only this workspace's own approved strategy for the brand is visible.
  const { data: strategy } = await ctx.supabase
    .from("strategies")
    .select("id, content_calendar")
    .eq("org_id", ctx.orgId)
    .eq("brand_id", i.brandId)
    .eq("status", "approved")
    .maybeSingle();
  if (!strategy) throw new AppError("VALIDATION_ERROR", "Approve a strategy for this brand first. The batch uses its calendar.", 400);

  const { items, skipped } = selectBatchItems((strategy.content_calendar ?? []) as CalendarItemLike[], {
    today: i.today ?? new Date().toISOString().slice(0, 10),
    indexes: i.indexes,
  });

  const brief = ESTIMATED_CREDITS["studio.brief"] ?? 1;
  const priced: Plan["items"] = [];
  for (const item of items) {
    let credits = brief;
    if (i.mode === "images") {
      assertImageModel(model, item.aspectRatio);
      credits += (await estimateStudioImages({ model, aspectRatio: item.aspectRatio, count: item.postType === "carousel" ? BATCH_CAROUSEL_SLIDES : 1 })).credits;
    }
    priced.push({ ...item, postType: i.mode === "caption" ? "single" : item.postType, credits });
  }
  return { strategyId: strategy.id, model, items: priced, skipped, totalCredits: priced.reduce((a, x) => a + x.credits, 0) };
}

/** What the batch would make, what it skips and why, and the price. Free to call; nothing is created. */
export const previewContentBatchAction = withOrgAction({ feature: FEATURE, level: "view", input: batchInput }, async (ctx, i) => {
  const p = await plan(ctx, i);
  return { strategyId: p.strategyId, items: p.items, skipped: p.skipped, totalCredits: p.totalCredits };
});

/**
 * Make this week's posts. Each post runs as its own jobs (caption, then picture, then saved as a ready content item),
 * so a failure in one post never stops the others and each step is charged only for what it made.
 */
export const startContentBatchAction = withOrgAction({ feature: FEATURE, level: "full", input: batchInput }, async (ctx, i) => {
  const p = await plan(ctx, i);
  if (p.items.length === 0) throw new AppError("VALIDATION_ERROR", "There is nothing to make for these dates. Choose calendar items or another week.", 400);
  await assertBalance(ctx, p.totalCredits);

  await refuseIfAiPaused(ctx);
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("start_content_batch", {
    p_org: ctx.orgId,
    p_brand: i.brandId,
    p_user: ctx.user.id,
    p_strategy: p.strategyId,
    p_mode: i.mode,
    p_style: i.styleId,
    p_model: p.model,
    p_items: p.items.map((x) => ({ calendar_index: x.calendarIndex, platform: x.platform, post_type: x.postType, aspect_ratio: x.aspectRatio })) as Json,
    p_skipped: p.skipped.map((x) => ({ calendar_index: x.calendarIndex, title: x.title, reason: x.reason })) as Json,
    p_estimate: p.totalCredits,
  });
  if (error || !data?.length) {
    const readable = error?.code === "P0001" ? error.message : "Could not start the batch. Please try again.";
    if (error?.code !== "P0001") ctx.log.error("could not start content batch", { error: error?.message });
    throw new AppError(error?.code === "P0001" ? "VALIDATION_ERROR" : "INTERNAL_ERROR", readable, error?.code === "P0001" ? 400 : 500);
  }

  // Queue every caption job. One that cannot be queued is failed with a reason; the others carry on.
  let queued = 0;
  const message = "The job queue was not reachable, so this post was not started. Nothing was charged.";
  for (const row of data) {
    try {
      await enqueueJob("studio.brief", row.job_id);
      queued++;
    } catch (e) {
      ctx.log.error("could not enqueue batch item", { job_id: row.job_id, error: e instanceof Error ? e.message : String(e) });
      await Promise.all([
        admin.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", row.job_id),
        admin.from("studio_jobs").update({ status: "failed", error_message: message }).eq("id", row.studio_job_id).eq("status", "drafting"),
      ]);
    }
  }
  if (queued === 0) throw new AppError("INTERNAL_ERROR", "The job queue is not reachable right now. Nothing was charged. Please try again in a minute.", 503);

  revalidatePath("/content");
  revalidatePath("/studio");
  return { batchId: data[0]!.batch_id, posts: data.length, queued, skipped: p.skipped, estimatedCredits: p.totalCredits };
});
