"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, type Logger } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";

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
 * "Sync comments now": ask the worker to read the comments of the brand's posts that have an automation.
 * The database checks the permission again and limits how often it can be asked.
 */
export const syncCommentsAction = withOrgAction(
  { feature: "leads", level: "edit", input: z.object({ brandId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { data: brand, error: brandErr } = await ctx.supabase.from("brands").select("id").eq("id", input.brandId).eq("org_id", ctx.orgId).maybeSingle();
    if (brandErr) throw refused(ctx.log, brandErr, "Could not check that brand. Please try again.");
    if (!brand) throw new AppError("NOT_FOUND", "That brand was not found in this workspace.", 404);

    const { data, error } = await ctx.supabase.rpc("request_comment_sync", { p_brand: brand.id });
    if (error) throw refused(ctx.log, error, "Could not ask for a sync. Please try again.");
    revalidatePath("/leads");
    return { queued: data ?? 0 };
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
