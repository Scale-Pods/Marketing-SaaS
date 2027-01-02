"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, ESTIMATED_CREDITS, HASHTAG, LOOK_TEXT_MAX, OWN_LOOK_ID, STUDIO_PLATFORMS, STUDIO_RATIOS, CAROUSEL_SLIDES, CHANGE_LIMITS, MAX_VARIANTS, designSchema, finishedDesign, otherPlatforms, shapeFor } from "@growth-os/shared";
import { DEFAULT_IMAGE_MODEL } from "@growth-os/ai";
import type { StudioCopy, StudioJob, StudioSlide } from "@growth-os/db";
import { plannedSource } from "@/lib/api/planned-source";
import { changeNote, markSaved, restoreWords, startChange } from "@/lib/api/post-change";
import { alsoInput, askedVersions, editedVersions, savedPosts, versionEditsInput } from "@/lib/api/platform-versions";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { enqueueJob } from "@/lib/server-only/queue";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { assertImageModel as imageModel, assertLook as lookExists, estimateStudioImages, startStudioJob } from "@/lib/api/studio-jobs";

// Access: `view` sees jobs and prices, `edit` changes prompts and copy and saves to content, `full` spends credits.
const FEATURE = "studio";
const uuid = z.string().uuid();
const ratio = z.enum(STUDIO_RATIOS);
const styleId = z.string().regex(/^[a-z0-9-]{1,60}$/, "Unknown look");

async function loadStudio(ctx: OrgContext, id: string): Promise<StudioJob> {
  // RLS: only a studio job of the caller's own workspace is visible here.
  const { data } = await ctx.supabase.from("studio_jobs").select("*").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That studio job was not found.", 404);
  return data as StudioJob;
}

/** Price for a number of images, before anything is made. Free to call. */
export const estimateStudioAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ model: z.string().max(80), aspectRatio: ratio, count: z.number().int().min(1).max(CAROUSEL_SLIDES.max) }).strict() },
  async (_ctx, i) => {
    imageModel(i.model, i.aspectRatio, false);
    return estimateStudioImages(i);
  },
);

/** Step 1 (about 1 credit): write the caption and the image prompt. Nothing is drawn yet; the customer reviews first. */
export const startStudioBriefAction = withOrgAction(
  {
    feature: FEATURE,
    level: "full",
    input: z
      .object({
        brandId: uuid,
        topic: z.string().trim().min(1).max(1000),
        platform: z.enum(STUDIO_PLATFORMS),
        /** The other platforms to make it for. */
        also: alsoInput,
        styleId,
        /** With the look "own": what they typed about it. Empty: the AI chooses. */
        lookText: z.string().trim().max(LOOK_TEXT_MAX).optional(),
        aspectRatio: ratio.optional(),
        model: z.string().max(80).optional(),
        postType: z.enum(["single", "carousel"]).default("single"),
        variantCount: z.number().int().min(1).max(MAX_VARIANTS).optional(),
        slideCount: z.number().int().min(CAROUSEL_SLIDES.min).max(CAROUSEL_SLIDES.max).optional(),
        sourceKind: z.enum(["topic", "trend", "strategy"]).default("topic"),
        signalId: uuid.optional(),
        planPostId: uuid.optional(),
        referenceMediaPath: z.string().max(500).optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    const look = await lookExists(ctx, i.styleId);
    const others = otherPlatforms(i.platform, i.also);
    const aspectRatio = i.aspectRatio ?? (look && others.length === 0 ? look.defaultRatio : shapeFor([i.platform, ...others]));
    const model = i.model ?? DEFAULT_IMAGE_MODEL;
    imageModel(model, aspectRatio, Boolean(i.referenceMediaPath));
    if (i.sourceKind === "trend" && !i.signalId) throw new AppError("VALIDATION_ERROR", "Choose the trend to write about.", 400);
    if (i.sourceKind === "strategy" && !i.planPostId) throw new AppError("VALIDATION_ERROR", "Choose the planned post to make.", 400);
    if (i.referenceMediaPath && !i.referenceMediaPath.startsWith(`org/${ctx.orgId}/`)) throw new AppError("VALIDATION_ERROR", "That reference image was not found in this workspace.", 400);

    const planned = i.sourceKind === "strategy" ? await plannedSource(ctx, i.brandId, i.planPostId!) : {};
    const carousel = i.postType === "carousel";
    const pictures = carousel ? (i.slideCount ?? CAROUSEL_SLIDES.default) : 1;
    // Whether a described look is made of words is known only once the brief is written; the worker looks at it again.
    const also = askedVersions(i.platform, i.also, { kind: "picture", count: pictures, drawn: { ratio: aspectRatio, madeOfWords: look?.rendersText ?? false } });
    const r = await startStudioJob(
      ctx,
      "studio.brief",
      i.brandId,
      {
        topic: i.topic,
        platform: i.platform,
        aspect_ratio: aspectRatio,
        style_id: i.styleId,
        look_text: i.styleId === OWN_LOOK_ID ? i.lookText : undefined,
        also,
        model,
        post_type: i.postType,
        variant_count: carousel ? 1 : (i.variantCount ?? 1),
        slide_count: carousel ? (i.slideCount ?? CAROUSEL_SLIDES.default) : undefined,
        source_kind: i.sourceKind,
        signal_id: i.signalId,
        ...planned,
        reference_media_path: i.referenceMediaPath,
      },
      ESTIMATED_CREDITS["studio.brief"] ?? 1,
    );
    // Also show what the pictures will cost, so the next step's price is known up front.
    const images = await estimateStudioImages({ model, aspectRatio, count: carousel ? (i.slideCount ?? CAROUSEL_SLIDES.default) : (i.variantCount ?? 1) });
    revalidatePath("/studio");
    return { ...r, imageEstimate: images };
  },
);

/** Edit the caption, the image prompt or a slide before (or after) generating. Not while something is running. */
export const updateStudioDraftAction = withOrgAction(
  {
    feature: FEATURE,
    level: "edit",
    input: z
      .object({
        studioJobId: uuid,
        imagePrompt: z.string().trim().min(10).max(4000).optional(),
        copy: z
          .object({
            hook: z.string().max(300).optional(),
            body: z.string().max(3000).optional(),
            hashtags: z.array(z.string().regex(HASHTAG, "Hashtags start with # and have no spaces")).max(30).optional(),
            cta: z.string().max(300).optional(),
          })
          .strict()
          .optional(),
        slides: z
          .array(
            z
              .object({ idx: z.number().int().min(0).max(7), title: z.string().max(120).optional(), caption: z.string().max(600).optional(), imagePrompt: z.string().trim().min(10).max(4000).optional() })
              .strict(),
          )
          .max(CAROUSEL_SLIDES.max)
          .optional(),
        /** The words for the other platforms. */
        versions: versionEditsInput,
      })
      .strict(),
  },
  async (ctx, i) => {
    const s = await loadStudio(ctx, i.studioJobId);
    if (s.status === "drafting" || s.status === "generating") throw new AppError("VALIDATION_ERROR", "This is still being worked on. Wait for it to finish.", 400);
    const patch: { image_prompt?: string; copy?: StudioCopy; slides?: StudioSlide[]; versions?: StudioJob["versions"] } = {};
    if (i.imagePrompt !== undefined) {
      if (s.post_type !== "single") throw new AppError("VALIDATION_ERROR", "A carousel has one prompt per slide. Edit the slide instead.", 400);
      patch.image_prompt = i.imagePrompt;
    }
    if (i.copy) patch.copy = { ...s.copy, ...i.copy };
    if (i.versions) patch.versions = editedVersions(s.versions, i.versions);
    if (i.slides) {
      const slides = [...s.slides];
      for (const e of i.slides) {
        const at = slides.findIndex((x) => x.idx === e.idx);
        if (at < 0) throw new AppError("VALIDATION_ERROR", "That slide does not exist.", 400);
        slides[at] = { ...slides[at]!, ...(e.title !== undefined && { title: e.title }), ...(e.caption !== undefined && { caption: e.caption }), ...(e.imagePrompt !== undefined && { image_prompt: e.imagePrompt }) };
      }
      patch.slides = slides;
    }
    if (Object.keys(patch).length === 0) throw new AppError("VALIDATION_ERROR", "Nothing to change.", 400);

    // Studio rows are server-written (browsers have no update policy); the row was checked above with the caller's own access.
    const { error } = await createAdminClient()
      .from("studio_jobs")
      .update(patch)
      .eq("id", s.id)
      .eq("org_id", ctx.orgId)
      .in("status", ["draft_ready", "done", "failed"]);
    if (error) throw new AppError("VALIDATION_ERROR", "Could not save the change. Please try again.", 400);
    revalidatePath("/studio");
    return { studioJobId: s.id };
  },
);

/** Step 2 (paid): make the pictures. The price is shown first by estimateStudioAction; this reserves exactly that. */
export const generateStudioAction = withOrgAction(
  { feature: FEATURE, level: "full", input: z.object({ studioJobId: uuid, slide: z.number().int().min(0).max(7).optional() }).strict() },
  async (ctx, i) => {
    const s = await loadStudio(ctx, i.studioJobId);
    const count = i.slide !== undefined ? 1 : s.post_type === "single" ? s.variant_count : s.slides.length;
    if (count < 1) throw new AppError("VALIDATION_ERROR", "There is nothing to draw yet. Write the brief first.", 400);
    imageModel(s.model, s.aspect_ratio, Boolean(s.reference_media_path));
    const estimate = await estimateStudioImages({ model: s.model, aspectRatio: s.aspect_ratio, count });
    const r = await startStudioJob(ctx, "studio.generate", s.brand_id, { studio_job_id: s.id, ...(i.slide !== undefined && { slide: i.slide }) }, estimate.credits);
    revalidatePath("/studio");
    return { ...r, estimate };
  },
);

/** Other words or another layout on a designed picture. The same artwork is used, so it costs nothing. */
export const updateStudioDesignAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ studioJobId: uuid, design: designSchema }).strict() }, async (ctx, i) => {
  const s = await loadStudio(ctx, i.studioJobId);
  if (!finishedDesign(s.design)) throw new AppError("VALIDATION_ERROR", "That picture has no words to change.", 400);
  const admin = createAdminClient();
  const design = { ...i.design, accent: i.design.headline.includes(i.design.accent) ? i.design.accent : "", points: i.design.points.filter(Boolean) };
  const { data: jobId, error } = await admin.rpc("start_studio_design", { p_org: ctx.orgId, p_user: ctx.user.id, p_row: s.id, p_design: design });
  if (error || !jobId) {
    if (error?.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
    ctx.log.error("could not start setting the words", { error: error?.message });
    throw new AppError("INTERNAL_ERROR", "Could not change the picture. Please try again.", 500);
  }
  try {
    await enqueueJob("studio.generate", jobId);
  } catch (e) {
    ctx.log.error("could not enqueue setting the words", { job_id: jobId, error: e instanceof Error ? e.message : String(e) });
    const message = "The job queue is not reachable right now. Your picture is as it was. Please try again in a minute.";
    await admin.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", jobId);
    await admin.from("studio_jobs").update({ status: "done", error_message: message }).eq("id", s.id).eq("job_id", jobId);
    throw new AppError("INTERNAL_ERROR", message, 503);
  }
  revalidatePath("/studio");
  revalidatePath("/create");
  return { jobId };
});

/** New words for a finished post, as asked (about 1 credit). The words before are kept. */
export const changeStudioWordsAction = withOrgAction(
  { feature: FEATURE, level: "full", input: z.object({ studioJobId: uuid, note: changeNote }).strict() },
  async (ctx, i) => {
    const s = await loadStudio(ctx, i.studioJobId);
    const r = await startChange(ctx, { kind: "studio.revise", rowId: s.id, note: i.note, was: s.status, credits: ESTIMATED_CREDITS["studio.revise"] ?? 1 });
    revalidatePath("/studio");
    return r;
  },
);

/** One more picture, made from one that is there and changed as asked. The price of one picture, shown beforehand. */
export const changeStudioPictureAction = withOrgAction(
  { feature: FEATURE, level: "full", input: z.object({ studioJobId: uuid, note: changeNote, from: z.number().int().min(0).max(CHANGE_LIMITS.pictures - 1) }).strict() },
  async (ctx, i) => {
    const s = await loadStudio(ctx, i.studioJobId);
    imageModel(s.model, s.aspect_ratio, true);
    const estimate = await estimateStudioImages({ model: s.model, aspectRatio: s.aspect_ratio, count: 1 });
    const r = await startChange(ctx, { kind: "studio.generate", rowId: s.id, note: i.note, from: i.from, was: s.status, credits: estimate.credits });
    revalidatePath("/studio");
    return r;
  },
);

/** Bring earlier words back. Free. */
export const restoreStudioWordsAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ studioJobId: uuid, index: z.number().int().min(0).max(CHANGE_LIMITS.history - 1) }).strict() },
  async (ctx, i) => {
    await restoreWords(ctx, "studio_jobs", await loadStudio(ctx, i.studioJobId), i.index);
    revalidatePath("/studio");
    return { studioJobId: i.studioJobId };
  },
);

/** Keep the result: a finished studio job becomes a ready post for each platform (the chosen variant, or every finished slide). */
export const saveStudioToContentAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ studioJobId: uuid, variant: z.number().int().min(0).max(CHANGE_LIMITS.pictures - 1).default(0) }).strict() },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase.rpc("save_studio_to_content", { p_studio: i.studioJobId, p_variant: i.variant });
    if (error) throw new AppError(error.code === "42501" ? "FORBIDDEN" : "VALIDATION_ERROR", error.message, error.code === "42501" ? 403 : 400);
    await markSaved(ctx, "studio_jobs", i.studioJobId);
    revalidatePath("/studio");
    revalidatePath("/review");
    return savedPosts(ctx, "studio_jobs", i.studioJobId, data as string);
  },
);

const MAX_SAVED_LOOKS = 40;

/** Keep the look of a finished post for next time. Looks belong to the whole workspace, so an owner or admin decides. */
export const saveLookAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ studioJobId: uuid, label: z.string().trim().min(1).max(80), variant: z.number().int().min(0).max(CHANGE_LIMITS.pictures - 1).default(0) }).strict() },
  async (ctx, i) => {
    if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only an owner or admin can save a look for the workspace.", 403);
    const s = await loadStudio(ctx, i.studioJobId);
    if (s.style_id !== OWN_LOOK_ID || !s.look.direction) throw new AppError("VALIDATION_ERROR", "Only a look that was described in words, or chosen by the AI, can be saved.", 400);
    const { count, error: counted } = await ctx.supabase.from("style_presets").select("id", { count: "exact", head: true }).eq("org_id", ctx.orgId);
    if (counted) throw new AppError("INTERNAL_ERROR", "Could not save the look. Please try again.", 500);
    if ((count ?? 0) >= MAX_SAVED_LOOKS) throw new AppError("VALIDATION_ERROR", `You have ${MAX_SAVED_LOOKS} saved looks. Delete one first.`, 400);
    const example = s.post_type === "carousel" ? s.slides.find((x) => x.output)?.output : (s.outputs[i.variant] ?? s.outputs[0]);
    const styleKey = `look-${crypto.randomUUID()}`;
    const { error } = await ctx.supabase.from("style_presets").insert({
      org_id: ctx.orgId,
      style_key: styleKey,
      label: i.label,
      direction: s.look.direction,
      avoid: s.look.avoid ?? "",
      default_ratio: s.aspect_ratio,
      renders_text: s.look.renders_text === true,
      brand_colours: s.look.brand_colours !== false,
      example_path: example?.thumb_path ?? null,
      created_by: ctx.user.id,
    });
    if (error) {
      ctx.log.error("could not save look", { error: error.message });
      throw new AppError("INTERNAL_ERROR", "Could not save the look. Please try again.", 500);
    }
    revalidatePath("/studio");
    return { styleKey };
  },
);

/** Remove a saved look. Posts already made with it stay as they are. */
export const deleteLookAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ styleKey: styleId }).strict() }, async (ctx, i) => {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only an owner or admin can delete a saved look.", 403);
  const { data, error } = await ctx.supabase.from("style_presets").delete().eq("org_id", ctx.orgId).eq("style_key", i.styleKey).select("id");
  if (error) throw new AppError("INTERNAL_ERROR", "Could not delete the look. Please try again.", 500);
  if (!data.length) throw new AppError("NOT_FOUND", "That look was not found.", 404);
  revalidatePath("/studio");
  return { styleKey: i.styleKey };
});
