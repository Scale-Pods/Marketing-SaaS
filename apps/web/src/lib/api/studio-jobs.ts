import "server-only";
import { AppError, OWN_LOOK_ID, STUDIO_RATIOS, getStudioStyle, styleFromPreset, type StudioStyle, creditsText } from "@growth-os/shared";
import { cachedCostSource, currentModel, estimateImages, imageModels, supabaseCostSource, type CostSource } from "@growth-os/ai";
import type { Json } from "@growth-os/db";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { enqueueJob } from "@/lib/server-only/queue";
import type { OrgContext } from "@/lib/api/with-org";
import { refuseIfAiPaused } from "@/lib/api/jobs";

let costSource: CostSource | null = null;

/** The image model must be one we offer, able to make this ratio (and take a reference image when one is given). */
export function assertImageModel(id: string, aspectRatio: string, withReference = false) {
  const m = imageModels().find((x) => x.id === currentModel(id));
  if (!m) throw new AppError("VALIDATION_ERROR", "That image model is not available.", 400);
  if (m.aspectRatios && !m.aspectRatios.includes(aspectRatio)) throw new AppError("VALIDATION_ERROR", `That model cannot make ${aspectRatio} images.`, 400);
  if (withReference && !m.acceptsReferenceImage) throw new AppError("VALIDATION_ERROR", "That model cannot use a reference image.", 400);
  return m;
}

/**
 * A built-in look, one of this workspace's own saved looks (read with the caller's own access), or null for a look that
 * is described in words or left to the AI.
 */
export async function assertLook(ctx: OrgContext, id: string): Promise<StudioStyle | null> {
  if (id === OWN_LOOK_ID) return null;
  const builtIn = getStudioStyle(id);
  if (builtIn) return builtIn;
  const { data } = await ctx.supabase.from("style_presets").select("style_key, label, direction, avoid, default_ratio, renders_text, brand_colours").eq("org_id", ctx.orgId).eq("style_key", id).eq("enabled", true).maybeSingle();
  if (!data) throw new AppError("VALIDATION_ERROR", "That look is not available.", 400);
  return styleFromPreset(data);
}

/** Prices are global configuration the browser cannot read; the server reads them with the admin client. */
export function prices(): CostSource {
  if (!costSource) {
    const admin = createAdminClient();
    costSource = cachedCostSource(
      supabaseCostSource((model) => admin.from("ai_cost_table").select("model, unit, usd_per_unit").eq("model", model).eq("active", true).maybeSingle() as never),
    );
  }
  return costSource;
}

/** The estimate shown before images are made. It is exactly what the job will reserve. */
export async function estimateStudioImages(a: { model: string; aspectRatio: string; count: number }): Promise<{ credits: number; usd: number }> {
  try {
    return await estimateImages(prices(), a);
  } catch {
    throw new AppError("VALIDATION_ERROR", "That image model has no price set, so it cannot be used yet.", 400);
  }
}

/**
 * What pictures cost with one model, for the form: credits by shape, then by number of pictures (one picture first).
 * A shape that is not square costs more with some models. Null when the model has no price, so it is not offered.
 */
export async function studioPriceList(model: string, most: number): Promise<Record<string, number[]> | null> {
  try {
    const list: Record<string, number[]> = {};
    for (const ratio of STUDIO_RATIOS) {
      const row: number[] = [];
      for (let count = 1; count <= most; count++) row.push((await estimateImages(prices(), { model, aspectRatio: ratio, count })).credits);
      list[ratio] = row;
    }
    return list;
  } catch {
    return null;
  }
}

export async function assertBalance(ctx: OrgContext, needed: number) {
  const { data: bal } = await ctx.supabase.from("credit_balance").select("balance").eq("org_id", ctx.orgId).maybeSingle();
  const have = bal?.balance ?? 0;
  if (have < needed) {
    throw new AppError("INSUFFICIENT_CREDITS", `This needs about ${creditsText(needed)} and you have ${creditsText(have)}. Add credits or wait for your monthly refill.`, 402);
  }
}

/**
 * Start a Studio job (brief or generation).
 * 1. Refuse early if the workspace clearly cannot afford it (the worker still reserves the real amount).
 * 2. The database creates the job and claims or creates the studio row in ONE transaction. The workspace comes
 *    from the session, never from the request.
 * 3. Queue it. If the queue is unreachable, the job and the studio row are failed with a reason straight away.
 */
export async function startStudioJob(
  ctx: OrgContext,
  kind: "studio.brief" | "studio.generate",
  brandId: string,
  input: Record<string, Json | undefined>,
  estimatedCredits: number,
): Promise<{ jobId: string; studioJobId: string; estimatedCredits: number }> {
  await assertBalance(ctx, estimatedCredits);

  await refuseIfAiPaused(ctx);
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("start_studio_job", { p_kind: kind, p_org: ctx.orgId, p_brand: brandId, p_user: ctx.user.id, p_input: input as Json });
  if (error || !data?.[0]) {
    const readable = error?.code === "P0001" ? error.message : "Could not start this. Please try again.";
    if (error?.code !== "P0001") ctx.log.error("could not start studio job", { kind, error: error?.message });
    throw new AppError(error?.code === "P0001" ? "VALIDATION_ERROR" : "INTERNAL_ERROR", readable, error?.code === "P0001" ? 400 : 500);
  }
  const { job_id: jobId, row_id: studioJobId } = data[0];

  try {
    await enqueueJob(kind, jobId);
  } catch (e) {
    ctx.log.error("could not enqueue studio job", { job_id: jobId, kind, error: e instanceof Error ? e.message : String(e) });
    const message = "The job queue is not reachable right now. Nothing was charged. Please try again in a minute.";
    await Promise.all([
      admin.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", jobId),
      admin.from("studio_jobs").update({ status: "failed", error_message: message }).eq("id", studioJobId).eq("job_id", jobId).in("status", ["drafting", "generating"]),
    ]);
    throw new AppError("INTERNAL_ERROR", message, 503);
  }
  return { jobId, studioJobId, estimatedCredits };
}
