import "server-only";
import { AppError, estimateVideo, videoCostModel, type VideoEngine, type VideoEstimate, type VideoResolution } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { enqueueJob } from "@/lib/server-only/queue";
import type { OrgContext } from "@/lib/api/with-org";
import { prices } from "@/lib/api/studio-jobs";
import { refuseIfAiPaused } from "@/lib/api/jobs";

/** The price per second from the database's cost table (it can change without a deploy). */
async function rateFor(engine: VideoEngine, resolution: VideoResolution): Promise<number> {
  try {
    return (await prices().get(videoCostModel(engine, resolution))).usdPerUnit;
  } catch {
    throw new AppError("VALIDATION_ERROR", "That engine is not offered at that quality, or has no price set yet.", 400);
  }
}

/** The estimate shown before any spend: the same function the worker uses, priced from the database. */
export async function estimateVideoRun(a: {
  engine: VideoEngine;
  resolution: VideoResolution;
  shots: { seconds: number; status?: string }[];
  voiceover: boolean;
  music: boolean;
  alreadySpentUsd?: number;
  audioAlreadyMade?: boolean;
}): Promise<VideoEstimate> {
  return estimateVideo({ ...a, rateOverride: await rateFor(a.engine, a.resolution) });
}

/**
 * Start a video job (storyboard, AI clips or motion).
 * The database creates the job and claims or creates the video row in ONE transaction, and refuses a run that would take
 * the video over the USD 5 limit or a workspace past two videos at once. The workspace comes from the session.
 * If the queue is unreachable the job and the video row are failed with a reason straight away.
 */
export async function startVideoJob(
  ctx: OrgContext,
  kind: "video.storyboard" | "video.generate" | "video.motion",
  brandId: string,
  input: Record<string, Json | undefined>,
): Promise<{ jobId: string; videoJobId: string }> {
  await refuseIfAiPaused(ctx);
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("start_video_job", { p_kind: kind, p_org: ctx.orgId, p_brand: brandId, p_user: ctx.user.id, p_input: input as Json });
  if (error || !data?.[0]) {
    const readable = error?.code === "P0001" ? error.message : "Could not start this. Please try again.";
    if (error?.code !== "P0001") ctx.log.error("could not start video job", { kind, error: error?.message });
    throw new AppError(error?.code === "P0001" ? "VALIDATION_ERROR" : "INTERNAL_ERROR", readable, error?.code === "P0001" ? 400 : 500);
  }
  const { job_id: jobId, row_id: videoJobId } = data[0];
  try {
    await enqueueJob(kind, jobId);
  } catch (e) {
    ctx.log.error("could not enqueue video job", { job_id: jobId, kind, error: e instanceof Error ? e.message : String(e) });
    const message = "The job queue is not reachable right now. Nothing was charged. Please try again in a minute.";
    await Promise.all([
      admin.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", jobId),
      admin.from("video_jobs").update({ status: "failed", error_message: message }).eq("id", videoJobId).eq("job_id", jobId).in("status", ["drafting", "generating"]),
    ]);
    throw new AppError("INTERNAL_ERROR", message, 503);
  }
  return { jobId, videoJobId };
}
