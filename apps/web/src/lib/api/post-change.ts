import "server-only";
import { z } from "zod";
import { AppError, CHANGE_LIMITS, bringBack, type EarlierWords, type WordsNow } from "@growth-os/shared";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { enqueueJob } from "@/lib/server-only/queue";
import { refuseIfAiPaused } from "@/lib/api/jobs";
import { assertBalance } from "@/lib/api/studio-jobs";
import type { OrgContext } from "@/lib/api/with-org";

/** Changing a finished post by saying what to change: what AI Studio and Carousel Studio accept and do alike. */

export const changeNote = z.string().trim().min(1, "Say what should change.").max(CHANGE_LIMITS.noteChars);

/**
 * Starts one change. The database claims the row and creates the job in one step; the caller has already read the row
 * with their own access. If the queue cannot be reached the post goes back to how it was.
 */
export async function startChange(ctx: OrgContext, a: { kind: "studio.revise" | "studio.generate" | "carousel.revise"; rowId: string; note: string; from?: number; was: string; credits: number }): Promise<{ jobId: string }> {
  await assertBalance(ctx, a.credits);
  await refuseIfAiPaused(ctx);
  const admin = createAdminClient();
  const { data: jobId, error } = await admin.rpc("start_post_change", { p_kind: a.kind, p_org: ctx.orgId, p_user: ctx.user.id, p_row: a.rowId, p_note: a.note, p_from: a.from });
  if (error || !jobId) {
    if (error?.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
    ctx.log.error("could not start a change", { kind: a.kind, error: error?.message });
    throw new AppError("INTERNAL_ERROR", "Could not start the change. Please try again.", 500);
  }
  try {
    await enqueueJob(a.kind, jobId);
  } catch (e) {
    ctx.log.error("could not enqueue a change", { job_id: jobId, kind: a.kind, error: e instanceof Error ? e.message : String(e) });
    const message = "The job queue is not reachable right now. Nothing was charged. Please try again in a minute.";
    await admin.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", jobId);
    await admin.from(a.kind === "carousel.revise" ? "carousel_jobs" : "studio_jobs").update({ status: a.was as "done", error_message: message }).eq("id", a.rowId).eq("job_id", jobId);
    throw new AppError("INTERNAL_ERROR", message, 503);
  }
  return { jobId };
}

interface Row {
  id: string;
  status: string;
  updated_at: string;
  copy: WordsNow["copy"];
  versions: WordsNow["versions"];
  outline?: unknown[];
  history?: unknown[];
}

/** What was just saved is what is on the screen. A failure here only leaves the reminder up. */
export async function markSaved(ctx: OrgContext, table: "studio_jobs" | "carousel_jobs", id: string): Promise<void> {
  const { error } = await createAdminClient().from(table).update({ unsaved: false }).eq("id", id).eq("org_id", ctx.orgId);
  if (error) ctx.log.warn("could not note that it was saved", { error: error.message });
}

/** Puts an earlier version of the words back (free). What is there now takes its place in the list. */
export async function restoreWords(ctx: OrgContext, table: "studio_jobs" | "carousel_jobs", row: Row, index: number): Promise<void> {
  if (row.status === "drafting" || row.status === "generating" || row.status === "rendering") throw new AppError("VALIDATION_ERROR", "This is still being worked on. Wait for it to finish.", 400);
  const slides = table === "carousel_jobs";
  const back = bringBack((row.history ?? []) as EarlierWords[], { copy: row.copy, versions: row.versions ?? [], ...(slides && { outline: row.outline }) }, index, new Date().toISOString());
  if (!back) throw new AppError("NOT_FOUND", "That earlier version is no longer there.", 404);
  // Written by the server (browsers have no update policy), and only if nothing changed since it was read.
  const { data, error } = await createAdminClient()
    .from(table)
    .update({ copy: back.words.copy, versions: back.words.versions, history: back.history, ...(back.words.outline && { outline: back.words.outline }), unsaved: true, error_message: null } as never)
    .eq("id", row.id)
    .eq("org_id", ctx.orgId)
    .eq("updated_at", row.updated_at)
    .select("id");
  if (error || !data?.length) throw new AppError("VALIDATION_ERROR", "Could not bring it back: the post just changed. Please try again.", 400);
}
