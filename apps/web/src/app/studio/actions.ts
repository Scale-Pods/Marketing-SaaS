"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, ESTIMATED_CREDITS, PLATFORM_DEFAULT_RATIO, STUDIO_PLATFORMS, STUDIO_RATIOS, CAROUSEL_SLIDES, MAX_VARIANTS, getStudioStyle } from "@growth-os/shared";
import { DEFAULT_IMAGE_MODEL, imageModels } from "@growth-os/ai";
import type { StudioCopy, StudioJob, StudioSlide } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { estimateStudioImages, startStudioJob } from "@/lib/api/studio-jobs";

// Access: `view` sees jobs and prices, `edit` changes prompts and copy and saves to content, `full` spends credits.
const FEATURE = "studio";
const uuid = z.string().uuid();
const ratio = z.enum(STUDIO_RATIOS);
const styleId = z.string().regex(/^[a-z0-9-]{1,60}$/, "Unknown look");

function imageModel(id: string, aspectRatio: string, withReference: boolean) {
  const m = imageModels().find((x) => x.id === id);
  if (!m) throw new AppError("VALIDATION_ERROR", "That image model is not available.", 400);
  if (m.aspectRatios && !m.aspectRatios.includes(aspectRatio)) throw new AppError("VALIDATION_ERROR", `That model cannot make ${aspectRatio} images.`, 400);
  if (withReference && !m.acceptsReferenceImage) throw new AppError("VALIDATION_ERROR", "That model cannot use a reference image.", 400);
  return m;
}

/** A built-in look, or one of this workspace's own (enabled) looks. */
async function lookExists(ctx: OrgContext, id: string): Promise<{ defaultRatio: string }> {
  const builtIn = getStudioStyle(id);
  if (builtIn) return { defaultRatio: builtIn.defaultRatio };
  const { data } = await ctx.supabase.from("style_presets").select("default_ratio").eq("org_id", ctx.orgId).eq("style_key", id).eq("enabled", true).maybeSingle();
  if (!data) throw new AppError("VALIDATION_ERROR", "That look is not available.", 400);
  return { defaultRatio: data.default_ratio };
}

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
        styleId,
        aspectRatio: ratio.optional(),
        model: z.string().max(80).optional(),
        postType: z.enum(["single", "carousel"]).default("single"),
        variantCount: z.number().int().min(1).max(MAX_VARIANTS).optional(),
        slideCount: z.number().int().min(CAROUSEL_SLIDES.min).max(CAROUSEL_SLIDES.max).optional(),
        sourceKind: z.enum(["topic", "trend", "strategy"]).default("topic"),
        signalId: uuid.optional(),
        strategyId: uuid.optional(),
        calendarIndex: z.number().int().min(0).max(199).optional(),
        referenceMediaPath: z.string().max(500).optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    const look = await lookExists(ctx, i.styleId);
    const aspectRatio = i.aspectRatio ?? (look.defaultRatio as (typeof STUDIO_RATIOS)[number]) ?? PLATFORM_DEFAULT_RATIO[i.platform];
    const model = i.model ?? DEFAULT_IMAGE_MODEL;
    imageModel(model, aspectRatio, Boolean(i.referenceMediaPath));
    if (i.sourceKind === "trend" && !i.signalId) throw new AppError("VALIDATION_ERROR", "Choose the trend to write about.", 400);
    if (i.sourceKind === "strategy" && !i.strategyId) throw new AppError("VALIDATION_ERROR", "Choose the strategy item to write about.", 400);
    if (i.referenceMediaPath && !i.referenceMediaPath.startsWith(`org/${ctx.orgId}/`)) throw new AppError("VALIDATION_ERROR", "That reference image was not found in this workspace.", 400);

    const carousel = i.postType === "carousel";
    const r = await startStudioJob(
      ctx,
      "studio.brief",
      i.brandId,
      {
        topic: i.topic,
        platform: i.platform,
        aspect_ratio: aspectRatio,
        style_id: i.styleId,
        model,
        post_type: i.postType,
        variant_count: carousel ? 1 : (i.variantCount ?? 1),
        slide_count: carousel ? (i.slideCount ?? CAROUSEL_SLIDES.default) : undefined,
        source_kind: i.sourceKind,
        signal_id: i.signalId,
        strategy_id: i.strategyId,
        calendar_index: i.calendarIndex,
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
            hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]{1,60}$/u, "Hashtags start with # and have no spaces")).max(30).optional(),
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
      })
      .strict(),
  },
  async (ctx, i) => {
    const s = await loadStudio(ctx, i.studioJobId);
    if (s.status === "drafting" || s.status === "generating") throw new AppError("VALIDATION_ERROR", "This is still being worked on. Wait for it to finish.", 400);
    const patch: { image_prompt?: string; copy?: StudioCopy; slides?: StudioSlide[] } = {};
    if (i.imagePrompt !== undefined) {
      if (s.post_type !== "single") throw new AppError("VALIDATION_ERROR", "A carousel has one prompt per slide. Edit the slide instead.", 400);
      patch.image_prompt = i.imagePrompt;
    }
    if (i.copy) patch.copy = { ...s.copy, ...i.copy };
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

/** Keep the result: a finished studio job becomes a ready content item (the chosen variant, or every finished slide). */
export const saveStudioToContentAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ studioJobId: uuid, variant: z.number().int().min(0).max(MAX_VARIANTS - 1).default(0) }).strict() },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase.rpc("save_studio_to_content", { p_studio: i.studioJobId, p_variant: i.variant });
    if (error) throw new AppError(error.code === "42501" ? "FORBIDDEN" : "VALIDATION_ERROR", error.message, error.code === "42501" ? 403 : 400);
    revalidatePath("/studio");
    revalidatePath("/content");
    return { contentItemId: data };
  },
);
