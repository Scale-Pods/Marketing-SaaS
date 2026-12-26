import "server-only";
import { AppError, JOB_KIND_TO_QUEUE, SPENDING_JOB_KINDS } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { enqueueJob } from "@/lib/server-only/queue";
import type { OrgContext } from "@/lib/api/with-org";

/**
 * For anything that spends credits: say it now rather than after the job is queued. The database refuses the spend as
 * well, where credits are reserved.
 */
export async function refuseIfAiPaused(ctx: OrgContext): Promise<void> {
  const { data: org, error } = await createAdminClient().from("organizations").select("ai_paused").eq("id", ctx.orgId).maybeSingle();
  if (error) {
    ctx.log.error("could not check the AI switch", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not start the job. Please try again.", 500);
  }
  if (org?.ai_paused) {
    throw new AppError("FORBIDDEN", "AI spending is paused for this workspace. An owner or admin can turn it back on in Settings. Nothing was charged.", 403);
  }
}

/**
 * Create the user-visible job row, then enqueue it. The org always comes from the session context.
 * If the queue cannot be reached the row is failed with a reason straight away: it never sits `queued` forever.
 */
export async function createJob(
  ctx: OrgContext,
  args: { kind: string; brandId?: string | null; input?: Json },
): Promise<{ jobId: string }> {
  if (!JOB_KIND_TO_QUEUE[args.kind]) throw new AppError("VALIDATION_ERROR", "Unknown job type.", 400);

  const admin = createAdminClient();
  if (SPENDING_JOB_KINDS.has(args.kind)) await refuseIfAiPaused(ctx);
  const { data, error } = await admin
    .from("jobs")
    .insert({
      org_id: ctx.orgId,
      brand_id: args.brandId ?? null,
      kind: args.kind,
      status: "queued",
      input_ref: args.input ?? null,
      created_by: ctx.user.id,
    })
    .select("id")
    .single();
  if (error || !data) {
    ctx.log.error("could not create job row", { error: error?.message });
    throw new AppError("INTERNAL_ERROR", "Could not start the job. Please try again.", 500);
  }

  await enqueueExistingJob(ctx, args.kind, data.id);
  return { jobId: data.id };
}

/**
 * Put a job row that already exists (made here or by a database function) on the queue. If the queue cannot be reached
 * the row is failed with a reason straight away, so it never sits `queued` forever.
 */
export async function enqueueExistingJob(ctx: Pick<OrgContext, "log">, kind: string, jobId: string): Promise<void> {
  try {
    await enqueueJob(kind, jobId);
  } catch (e) {
    ctx.log.error("could not enqueue job", { job_id: jobId, error: e instanceof Error ? e.message : String(e) });
    await createAdminClient()
      .from("jobs")
      .update({
        status: "failed",
        error_code: "QUEUE_UNAVAILABLE",
        error_message: "The job queue is not reachable right now. Nothing was charged. Please try again in a minute.",
        finished_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    throw new AppError("INTERNAL_ERROR", "The job queue is not reachable right now. Please try again in a minute.", 503);
  }
}
