"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, CAROUSEL_EXPORTS, CAROUSEL_RATIOS, CAROUSEL_SLIDE_LIMITS, CHANGE_LIMITS, ESTIMATED_CREDITS, HASHTAG, STUDIO_PLATFORMS, carouselOutlineSchema, outlineProblem } from "@growth-os/shared";
import type { CarouselJob, Json } from "@growth-os/db";
import { changeNote, markSaved, restoreWords, startChange } from "@/lib/api/post-change";
import { plannedSource } from "@/lib/api/planned-source";
import { alsoInput, askedVersions, editedVersions, savedPosts, versionEditsInput } from "@/lib/api/platform-versions";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { enqueueJob } from "@/lib/server-only/queue";
import { assertBalance } from "@/lib/api/studio-jobs";
import { deleteStudioItem } from "@/lib/api/studio-delete";
import { refuseIfAiPaused } from "@/lib/api/jobs";

// Access: `view` sees carousels, `edit` changes slides, renders and saves (rendering uses no AI and costs no credits),
// `full` writes the outline with AI (about 1 credit).
const FEATURE = "carousel_studio";
const uuid = z.string().uuid();

async function loadCarousel(ctx: OrgContext, id: string): Promise<CarouselJob> {
  // RLS: only a carousel of the caller's own workspace is visible here.
  const { data } = await ctx.supabase.from("carousel_jobs").select("*").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That carousel was not found.", 404);
  return data as CarouselJob;
}

/** Create the job (and claim or create the carousel row) in one transaction, then queue it; fail it visibly if the queue is down. */
async function startCarouselJob(ctx: OrgContext, kind: "carousel.outline" | "carousel.render", brandId: string, input: Record<string, Json | undefined>) {
  await refuseIfAiPaused(ctx);
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("start_carousel_job", { p_kind: kind, p_org: ctx.orgId, p_brand: brandId, p_user: ctx.user.id, p_input: input as Json });
  if (error || !data?.[0]) {
    const readable = error?.code === "P0001" ? error.message : "Could not start this. Please try again.";
    if (error?.code !== "P0001") ctx.log.error("could not start carousel job", { kind, error: error?.message });
    throw new AppError(error?.code === "P0001" ? "VALIDATION_ERROR" : "INTERNAL_ERROR", readable, error?.code === "P0001" ? 400 : 500);
  }
  const { job_id: jobId, row_id: carouselJobId } = data[0];
  try {
    await enqueueJob(kind, jobId);
  } catch (e) {
    ctx.log.error("could not enqueue carousel job", { job_id: jobId, kind, error: e instanceof Error ? e.message : String(e) });
    const message = "The job queue is not reachable right now. Nothing was charged. Please try again in a minute.";
    await Promise.all([
      admin.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", jobId),
      admin.from("carousel_jobs").update({ status: "failed", error_message: message }).eq("id", carouselJobId).eq("job_id", jobId).in("status", ["drafting", "rendering"]),
    ]);
    throw new AppError("INTERNAL_ERROR", message, 503);
  }
  return { jobId, carouselJobId };
}

/** Step 1 (about 1 credit): the AI drafts the slides and the caption. Nothing is rendered yet. */
export const startCarouselOutlineAction = withOrgAction(
  {
    feature: FEATURE,
    level: "full",
    input: z
      .object({
        brandId: uuid,
        topic: z.string().trim().min(1).max(1000),
        platform: z.enum(STUDIO_PLATFORMS),
        /** The other platforms to write it for. */
        also: alsoInput,
        aspectRatio: z.enum(CAROUSEL_RATIOS).default("4:5"),
        slideCount: z.number().int().min(CAROUSEL_SLIDE_LIMITS.min).max(CAROUSEL_SLIDE_LIMITS.max).default(CAROUSEL_SLIDE_LIMITS.default),
        sourceKind: z.enum(["topic", "trend", "strategy"]).default("topic"),
        signalId: uuid.optional(),
        planPostId: uuid.optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    if (i.sourceKind === "trend" && !i.signalId) throw new AppError("VALIDATION_ERROR", "Choose the trend to write about.", 400);
    if (i.sourceKind === "strategy" && !i.planPostId) throw new AppError("VALIDATION_ERROR", "Choose the planned post to make.", 400);
    const planned = i.sourceKind === "strategy" ? await plannedSource(ctx, i.brandId, i.planPostId!) : {};
    const estimated = ESTIMATED_CREDITS["carousel.outline"] ?? 1;
    await assertBalance(ctx, estimated);
    const r = await startCarouselJob(ctx, "carousel.outline", i.brandId, {
      topic: i.topic,
      platform: i.platform,
      also: askedVersions(i.platform, i.also, { kind: "slides", count: i.slideCount }),
      aspect_ratio: i.aspectRatio,
      slide_count: i.slideCount,
      source_kind: i.sourceKind,
      signal_id: i.signalId,
      ...planned,
    });
    revalidatePath("/carousel-studio");
    return { ...r, estimatedCredits: estimated };
  },
);

/** Edit the slides or the caption. The outline is checked with the same rules the renderer uses. */
export const updateCarouselOutlineAction = withOrgAction(
  {
    feature: FEATURE,
    level: "edit",
    input: z
      .object({
        carouselJobId: uuid,
        outline: z.array(z.unknown()).max(CAROUSEL_SLIDE_LIMITS.max).optional(),
        copy: z
          .object({ body: z.string().max(2200).optional(), hashtags: z.array(z.string().regex(HASHTAG, "Hashtags start with # and have no spaces")).max(30).optional() })
          .strict()
          .optional(),
        aspectRatio: z.enum(CAROUSEL_RATIOS).optional(),
        /** The words for the other platforms. */
        versions: versionEditsInput,
      })
      .strict(),
  },
  async (ctx, i) => {
    const c = await loadCarousel(ctx, i.carouselJobId);
    if (c.status === "drafting" || c.status === "rendering") throw new AppError("VALIDATION_ERROR", "This carousel is still being worked on. Wait for it to finish.", 400);
    const patch: Partial<CarouselJob> = {};
    if (i.outline !== undefined) {
      const problem = outlineProblem(i.outline);
      if (problem) throw new AppError("VALIDATION_ERROR", problem, 400);
      patch.outline = carouselOutlineSchema.parse(i.outline) as unknown as Json[];
      patch.slide_count = patch.outline.length;
    }
    if (i.copy) patch.copy = { ...c.copy, ...i.copy };
    if (i.versions) patch.versions = editedVersions(c.versions, i.versions);
    if (i.aspectRatio) patch.aspect_ratio = i.aspectRatio;
    if (Object.keys(patch).length === 0) throw new AppError("VALIDATION_ERROR", "Nothing to change.", 400);

    // Carousel rows are server-written (browsers have no update policy); the row was checked above with the caller's own access.
    const { error } = await createAdminClient().from("carousel_jobs").update(patch).eq("id", c.id).eq("org_id", ctx.orgId).in("status", ["draft_ready", "done", "failed"]);
    if (error) throw new AppError("VALIDATION_ERROR", "Could not save the change. Please try again.", 400);
    revalidatePath("/carousel-studio");
    return { carouselJobId: c.id };
  },
);

/** New words on the slides and in the post, as asked (about 1 credit). The slides are then drawn again, free. */
export const changeCarouselAction = withOrgAction(
  { feature: FEATURE, level: "full", input: z.object({ carouselJobId: uuid, note: changeNote }).strict() },
  async (ctx, i) => {
    const c = await loadCarousel(ctx, i.carouselJobId);
    const r = await startChange(ctx, { kind: "carousel.revise", rowId: c.id, note: i.note, was: c.status, credits: ESTIMATED_CREDITS["carousel.revise"] ?? 1 });
    revalidatePath("/carousel-studio");
    return r;
  },
);

/** Bring earlier words back and draw the slides again. Free. */
export const restoreCarouselAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ carouselJobId: uuid, index: z.number().int().min(0).max(CHANGE_LIMITS.history - 1) }).strict() },
  async (ctx, i) => {
    const c = await loadCarousel(ctx, i.carouselJobId);
    await restoreWords(ctx, "carousel_jobs", { ...c, outline: c.outline as unknown[] }, i.index);
    const r = await startCarouselJob(ctx, "carousel.render", c.brand_id, { carousel_job_id: c.id, exports: c.exports });
    revalidatePath("/carousel-studio");
    return r;
  },
);

/** Step 2 (free: no AI): render the slides. PNG always; PDF and MP4 when asked (MP4 takes longer). */
export const renderCarouselAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ carouselJobId: uuid, exports: z.array(z.enum(CAROUSEL_EXPORTS)).max(3).default(["png", "pdf"]) }).strict() },
  async (ctx, i) => {
    const c = await loadCarousel(ctx, i.carouselJobId);
    const r = await startCarouselJob(ctx, "carousel.render", c.brand_id, { carousel_job_id: c.id, exports: i.exports });
    revalidatePath("/carousel-studio");
    return r;
  },
);

/** Keep it: a rendered carousel becomes a ready post for each platform, with every slide in order (PDF and MP4 kept alongside). */
export const saveCarouselToContentAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ carouselJobId: uuid }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("save_carousel_to_content", { p_carousel: i.carouselJobId });
  if (error) throw new AppError(error.code === "42501" ? "FORBIDDEN" : "VALIDATION_ERROR", error.message, error.code === "42501" ? 403 : 400);
  await markSaved(ctx, "carousel_jobs", i.carouselJobId);
  revalidatePath("/carousel-studio");
  revalidatePath("/review");
  return savedPosts(ctx, "carousel_jobs", i.carouselJobId, data as string);
});

/** Remove a carousel for good. Its files go too, unless a copy saved to the content library still uses them. */
export const deleteCarouselAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ carouselJobId: uuid }).strict() }, async (ctx, i) => {
  const c = await loadCarousel(ctx, i.carouselJobId);
  // A motion video being made right now reads this carousel's slides.
  const { data: busy, error } = await ctx.supabase.from("video_jobs").select("id").eq("org_id", ctx.orgId).eq("carousel_job_id", c.id).eq("status", "generating").limit(1);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not check whether this carousel is in use. Please try again.", 500);
  if (busy.length) throw new AppError("VALIDATION_ERROR", "A video is being made from this carousel. Wait for it to finish, then delete it.", 400);
  const done = await deleteStudioItem(ctx, { kind: "carousel", id: c.id, brandId: c.brand_id, contentItemId: c.content_item_id });
  revalidatePath("/carousel-studio");
  revalidatePath("/video-studio");
  return done;
});
