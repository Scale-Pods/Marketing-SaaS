"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, type Logger } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { enqueueExistingJob } from "@/lib/api/jobs";

/**
 * The database decides who may do each of these (owner or admin to export, owner only to delete) and says why in
 * plain words. A rule it enforces on purpose starts with a CODE: and arrives as 'P0001'.
 */
function fromDatabase(error: { code?: string; message: string }, log: Logger, what: string): never {
  if (error.code === "42501") throw new AppError("FORBIDDEN", error.message, 403);
  if (error.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message.replace(/^[A-Z_]+:\s*/, ""), 400);
  log.error(`${what} failed`, { error: error.message, code: error.code });
  throw new AppError("INTERNAL_ERROR", "That did not work. Please try again.", 500);
}

/** Owner or admin: prepare a zip of everything in the workspace. A job builds it; the screen follows the job. */
export const requestExportAction = withOrgAction({ feature: "team", level: "view" }, async (ctx) => {
  const { data: jobId, error } = await ctx.supabase.rpc("request_data_export", { p_org: ctx.orgId });
  if (error || !jobId) fromDatabase(error ?? { message: "no job" }, ctx.log, "export request");
  await enqueueExistingJob(ctx, "data.export", jobId as string);
  ctx.log.info("data export requested", { job_id: jobId });
  revalidatePath("/settings/data");
  return { jobId: jobId as string };
});

/** Owner only: lock the workspace and delete it for good in 30 days. The exact name must be typed. */
export const requestDeletionAction = withOrgAction(
  { feature: "team", level: "view", input: z.object({ confirmName: z.string().min(1).max(200) }).strict() },
  async (ctx, input) => {
    const { data, error } = await ctx.supabase.rpc("request_workspace_deletion", { p_org: ctx.orgId, p_confirm_name: input.confirmName });
    if (error) fromDatabase(error, ctx.log, "workspace deletion request");
    ctx.log.warn("workspace scheduled for deletion", { scheduled_for: data });
    revalidatePath("/", "layout");
    return { scheduledFor: data as string };
  },
);

/** Owner only: change your mind during the 30 days. */
export const cancelDeletionAction = withOrgAction({ feature: "team", level: "view" }, async (ctx) => {
  const { error } = await ctx.supabase.rpc("cancel_workspace_deletion", { p_org: ctx.orgId });
  if (error) fromDatabase(error, ctx.log, "cancel deletion");
  ctx.log.info("workspace deletion canceled");
  revalidatePath("/", "layout");
  return { canceled: true };
});
