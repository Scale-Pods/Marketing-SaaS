"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, type Logger } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { createJob } from "@/lib/api/jobs";

/** The most failed messages one "Retry failed" puts back in the queue. */
const RETRY_BATCH = 100;
/** A private reply is only allowed this long after the comment. The database checks it again. */
const REPLY_WINDOW_MS = 7 * 86_400_000;

function refused(log: Logger, error: { code?: string; message: string }, fallback: string): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  if (error.code === "P0001") return new AppError("VALIDATION_ERROR", error.message, 400);
  log.error("lead action failed", { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", fallback, 500);
}

/**
 * "Sync comments now": read the comments of the brand's posts from the last 30 days, so everyone who commented is
 * listed and matching comments get their message. A job, so its progress and any refusal from Instagram show.
 */
export const syncCommentsAction = withOrgAction(
  { feature: "leads", level: "edit", input: z.object({ brandId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { data: brand, error: brandErr } = await ctx.supabase.from("brands").select("id").eq("id", input.brandId).eq("org_id", ctx.orgId).maybeSingle();
    if (brandErr) throw refused(ctx.log, brandErr, "Could not check that brand. Please try again.");
    if (!brand) throw new AppError("NOT_FOUND", "That brand was not found in this workspace.", 404);

    const { data: recent } = await ctx.supabase
      .from("jobs")
      .select("id, status, created_at")
      .eq("org_id", ctx.orgId)
      .eq("brand_id", brand.id)
      .eq("kind", "comments.read")
      .order("created_at", { ascending: false })
      .limit(1);
    const last = recent?.[0];
    const age = last ? Date.now() - Date.parse(last.created_at) : Infinity;
    // Already on its way: follow that one.
    if (last && (last.status === "queued" || last.status === "running") && age < 15 * 60_000) return { jobId: last.id };
    if (last?.status === "done" && age < 5 * 60_000) throw new AppError("VALIDATION_ERROR", "Comments were read a few minutes ago. Try again shortly.", 429);

    const { jobId } = await createJob(ctx, { kind: "comments.read", brandId: brand.id, input: {} });
    revalidatePath("/leads");
    return { jobId };
  },
);

export const retryLeadAction = withOrgAction(
  { feature: "leads", level: "edit", input: z.object({ leadId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { data: lead, error: findErr } = await ctx.supabase.from("leads").select("id").eq("id", input.leadId).eq("org_id", ctx.orgId).maybeSingle();
    if (findErr) throw refused(ctx.log, findErr, "Could not check that lead. Please try again.");
    if (!lead) throw new AppError("NOT_FOUND", "That lead was not found in this workspace.", 404);

    const { error } = await ctx.supabase.rpc("retry_lead", { p_lead: lead.id });
    if (error) throw refused(ctx.log, error, "Could not retry the message. Please try again.");
    revalidatePath("/leads");
    return { queued: 1 };
  },
);

/** Every failed message of the brand that can still be sent. Stops at the first refusal and says how far it got. */
export const retryFailedLeadsAction = withOrgAction(
  { feature: "leads", level: "edit", input: z.object({ brandId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { data: failed, error: findErr } = await ctx.supabase
      .from("leads")
      .select("id")
      .eq("org_id", ctx.orgId)
      .eq("brand_id", input.brandId)
      .eq("dm_status", "failed")
      .gt("commented_at", new Date(Date.now() - REPLY_WINDOW_MS).toISOString())
      .order("commented_at")
      .limit(RETRY_BATCH);
    if (findErr) throw refused(ctx.log, findErr, "Could not load the failed messages. Please try again.");
    if (!failed?.length) throw new AppError("VALIDATION_ERROR", "There is no failed message that can still be sent.", 400);

    let queued = 0;
    for (const lead of failed) {
      const { error } = await ctx.supabase.rpc("retry_lead", { p_lead: lead.id });
      if (error) {
        const reason = refused(ctx.log, error, "The database refused one of them.");
        revalidatePath("/leads");
        throw new AppError(reason.code, `Queued ${queued} of ${failed.length}, then stopped: ${reason.message}`, reason.statusCode);
      }
      queued += 1;
    }
    revalidatePath("/leads");
    return { queued };
  },
);
