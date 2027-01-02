"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  AppError, BRAND_LOOK_ID, CREATE_LIMITS, CREATE_NEEDS, CREATE_VIDEO, DEFAULT_ENGINE, DEFAULT_RESOLUTION, ESTIMATED_CREDITS, FEATURE_LEVELS, OWN_LOOK_ID,
  DESIGN_DEFAULT_MODEL, agentFormats, askFormats, createAskSchema, createSkill, createFormats, createPickSchema, ideasCredits, mostSlides, shapeFor,
} from "@growth-os/shared";
import { DEFAULT_IMAGE_MODEL } from "@growth-os/ai";
import type { CreateDraft, Json } from "@growth-os/db";
import { loadCreateAis } from "@/lib/api/ai-options";
import { refuseIfAiPaused } from "@/lib/api/jobs";
import { askedVersions } from "@/lib/api/platform-versions";
import { assertBalance, assertImageModel, assertLook, estimateStudioImages } from "@/lib/api/studio-jobs";
import { estimateVideoRun } from "@/lib/api/video-jobs";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { enqueueJob } from "@/lib/server-only/queue";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

// Access: pictures need Full on AI Studio, slides on Carousel Studio and videos on Video Studio, the same as in the studios
// themselves. One of them is enough to ask for ideas; what someone may not make is never offered, and refused when picked.
const CREATE = { feature: ["studio", "carousel_studio", "video_studio"], level: "full" } as const;
const mine = (ctx: OrgContext) => createFormats((f) => (ctx.levels[f] ?? 0) >= FEATURE_LEVELS.full);

async function loadDraft(ctx: OrgContext, id: string): Promise<CreateDraft> {
  // RLS: only a draft of the caller's own workspace is visible here.
  const { data } = await ctx.supabase.from("create_drafts").select("*").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That was not found. Start again with what you want to post.", 404);
  return data as CreateDraft;
}

/** What the database answered, or its reason in words. */
function started<T>(ctx: OrgContext, res: { data: T[] | null; error: { code?: string; message: string } | null }): T {
  const row = res.data?.[0];
  if (!res.error && row) return row;
  if (res.error?.code === "P0001") throw new AppError("VALIDATION_ERROR", res.error.message, 400);
  ctx.log.error("could not start on a post", { error: res.error?.message });
  throw new AppError("INTERNAL_ERROR", "Could not start this. Please try again.", 500);
}

/** Everything that was just started is failed with a reason, and the person is told. */
async function giveUp(jobId: string, draftId: string, code: string, message: string): Promise<never> {
  const failed = { status: "failed", error_message: message } as const;
  const admin = createAdminClient();
  await admin.from("jobs").update({ ...failed, error_code: code, finished_at: new Date().toISOString() }).eq("id", jobId);
  await Promise.all([
    admin.from("studio_jobs").update(failed).eq("job_id", jobId).in("status", ["drafting", "generating"]),
    admin.from("carousel_jobs").update(failed).eq("job_id", jobId).in("status", ["drafting", "rendering"]),
    admin.from("video_jobs").update(failed).eq("job_id", jobId).in("status", ["drafting", "generating"]),
    admin.from("create_drafts").update({ ...failed, job_id: null }).eq("id", draftId).eq("status", "making"),
    // ideas that were there before stay
    admin.from("create_drafts").update({ status: "ready", error_message: message }).eq("id", draftId).eq("status", "thinking").neq("ideas", "[]" as never),
  ]);
  await admin.from("create_drafts").update(failed).eq("id", draftId).eq("status", "thinking");
  throw new AppError("INTERNAL_ERROR", message, 503);
}

/** Queue the job. If the queue is unreachable, everything that was started is failed with a reason straight away. */
async function queue(ctx: OrgContext, kind: string, jobId: string, draftId: string) {
  try {
    await enqueueJob(kind, jobId);
  } catch (e) {
    ctx.log.error("could not enqueue a create job", { job_id: jobId, kind, error: e instanceof Error ? e.message : String(e) });
    await giveUp(jobId, draftId, "QUEUE_UNAVAILABLE", "The job queue is not reachable right now. Nothing was charged. Please try again in a minute.");
  }
}

/** What an uploaded file is, as the server noted it when it was checked. Only this workspace's own are found. */
async function uploadedKind(ctx: OrgContext, path: string): Promise<"picture" | "pdf"> {
  const { data } = await ctx.supabase.from("media_assets").select("kind").eq("org_id", ctx.orgId).eq("path", path).limit(1).maybeSingle();
  if (data?.kind === "reference-image") return "picture";
  if (data?.kind === "pdf") return "pdf";
  throw new AppError("VALIDATION_ERROR", "That file was not found in this workspace. Attach it again.", 400);
}

/** Three ideas for one sentence, a picture or a PDF (about 1 credit). Nothing is drawn yet. */
export const askIdeasAction = withOrgAction({ ...CREATE, input: createAskSchema }, async (ctx, i) => {
  if (i.styleId !== BRAND_LOOK_ID) await assertLook(ctx, i.styleId);
  if (i.file && !i.file.path.startsWith(`org/${ctx.orgId}/`)) throw new AppError("VALIDATION_ERROR", "That file was not found in this workspace.", 400);
  const formats = i.agent ? agentFormats(i.agent, mine(ctx)) : askFormats(mine(ctx), i.video);
  if (i.ai !== "fast" && !(await loadCreateAis(ctx.supabase)).some((o) => o.id === i.ai)) throw new AppError("VALIDATION_ERROR", "That AI is not switched on right now. Choose another.", 400);
  // a further post inside a conversation: it must be one of this workspace's own
  const thread = i.thread ? await loadDraft(ctx, i.thread) : null;
  if (formats.length === 0) throw new AppError("FORBIDDEN", i.video ? CREATE_NEEDS.video : CREATE_NEEDS.picture, 403);
  await assertBalance(ctx, ideasCredits());
  await refuseIfAiPaused(ctx);

  // A picture to copy the look of is the look, so none is described for it.
  const styleId = i.file?.use === "look" && i.styleId === BRAND_LOOK_ID ? OWN_LOOK_ID : i.styleId;
  const pdf = i.file?.path.toLowerCase().endsWith(".pdf");
  const input: Record<string, Json | undefined> = {
    ask: i.ask || (pdf ? "A post about the attached PDF" : "A post about what is in the attached picture"),
    platforms: i.platforms,
    formats,
    source_kind: i.source.kind,
    signal_id: i.source.kind === "trend" ? i.source.id : undefined,
    plan_post_id: i.source.kind === "strategy" ? i.source.id : undefined,
    post_id: i.source.kind === "post" ? i.source.id : undefined,
    style_id: styleId,
    look_text: styleId === OWN_LOOK_ID ? i.lookText || undefined : undefined,
    file_path: i.file?.path,
    file_name: i.file?.name,
    file_use: i.file?.use,
  };
  const admin = createAdminClient();
  const r = started(ctx, await admin.rpc("start_create_ideas", { p_org: ctx.orgId, p_brand: i.brandId, p_user: ctx.user.id, p_input: input as Json }));
  // noted before the job is queued, so the writer sees it
  const noted = await admin
    .from("create_drafts")
    .update({ agent: i.agent ?? (i.video ? "video" : "post"), skill: createSkill(i.skill)?.id ?? null, ai: i.ai, ...(thread && { thread_id: thread.thread_id ?? thread.id }) })
    .eq("id", r.row_id)
    .eq("org_id", ctx.orgId);
  if (noted.error) ctx.log.error("could not note how it was asked", { error: noted.error.message });
  await queue(ctx, "create.ideas", r.job_id, r.row_id);
  revalidatePath("/create");
  return { draftId: r.row_id };
});

/** New ideas for the same request (about 1 credit): after a change, an answer or an added file, or simply once more. */
export const newIdeasAction = withOrgAction(
  {
    ...CREATE,
    input: z
      .object({
        draftId: z.string().uuid(),
        note: z.string().trim().max(CREATE_LIMITS.noteChars).default(""),
        file: z.object({ path: z.string().min(10).max(500), name: z.string().trim().min(1).max(200) }).strict().optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    const d = await loadDraft(ctx, i.draftId);
    const kind = i.file ? await uploadedKind(ctx, i.file.path) : null;
    await assertBalance(ctx, ideasCredits());
    await refuseIfAiPaused(ctx);
    const r = started(ctx, await createAdminClient().rpc("start_create_ideas", { p_org: ctx.orgId, p_brand: d.brand_id, p_user: ctx.user.id, p_input: { draft_id: d.id, note: i.note } }));
    if (i.file && kind) {
      // before the job is queued, so the writer sees it. What was read from an earlier file no longer counts.
      const added = await createAdminClient()
        .from("create_drafts")
        .update({ file_path: i.file.path, file_name: i.file.name, file_kind: kind, file_use: "show", material: null })
        .eq("id", r.row_id)
        .eq("org_id", ctx.orgId);
      if (added.error) {
        ctx.log.error("could not add the file", { error: added.error.message });
        await giveUp(r.job_id, r.row_id, "INTERNAL_ERROR", "Your file could not be added. Nothing was charged. Please try again.");
      }
    }
    await queue(ctx, "create.ideas", r.job_id, r.row_id);
    revalidatePath("/create");
    return { draftId: r.row_id };
  },
);

/** Make one of the ideas: the words for every platform, then the picture or the slides. The price was shown with it. */
export const makeIdeaAction = withOrgAction({ ...CREATE, input: createPickSchema }, async (ctx, i) => {
  const d = await loadDraft(ctx, i.draftId);
  const idea = d.ideas[i.idea];
  if (!idea) throw new AppError("VALIDATION_ERROR", "Choose one of the ideas.", 400);
  if (!mine(ctx).includes(idea.format)) throw new AppError("FORBIDDEN", CREATE_NEEDS[idea.format], 403);
  const [main, ...also] = d.platforms;
  if (!main) throw new AppError("VALIDATION_ERROR", "Choose at least one platform.", 400);

  let credits: number;
  let settings: Record<string, Json | undefined>;
  const videoAlso = () => askedVersions(main, also, { kind: "video" }) ?? [];
  if (idea.format === "video") {
    // Only the scenes are written now (about 1 credit). Filming them is a separate yes, with the price on the button.
    const ratio = CREATE_VIDEO.ratios.find((r) => r === i.aspectRatio) ?? CREATE_VIDEO.ratio;
    const voiceover = i.voiceover ?? true;
    const film = await estimateVideoRun({ engine: DEFAULT_ENGINE, resolution: DEFAULT_RESOLUTION, shots: Array.from({ length: i.scenes }, () => ({ seconds: CREATE_VIDEO.seconds })), voiceover, music: i.music });
    if (film.overCeiling) throw new AppError("VALIDATION_ERROR", "That video would cost more than the limit for one video. Choose fewer scenes.", 400);
    credits = ESTIMATED_CREDITS["video.storyboard"] ?? 1;
    settings = { aspect_ratio: ratio, scenes: i.scenes, seconds: CREATE_VIDEO.seconds, voiceover, music: i.music, estimate_usd: film.totalUsd, also: videoAlso() };
  } else if (idea.format === "motion") {
    const voiceover = i.voiceover ?? false;
    const sound = voiceover || i.music ? (await estimateVideoRun({ engine: DEFAULT_ENGINE, resolution: DEFAULT_RESOLUTION, shots: [], voiceover, music: i.music })).credits : 0;
    credits = (ESTIMATED_CREDITS["carousel.outline"] ?? 1) + sound;
    settings = { slide_count: idea.slides ?? 4, voiceover, music: i.music, also: videoAlso() };
  } else if (idea.format === "picture") {
    const look = d.style_id === BRAND_LOOK_ID ? null : await assertLook(ctx, d.style_id);
    const design = i.design === "none" ? null : i.design;
    const model = i.model ?? (design ? DESIGN_DEFAULT_MODEL : DEFAULT_IMAGE_MODEL);
    const ratio = i.aspectRatio ?? shapeFor(d.platforms);
    assertImageModel(model, ratio, d.file_kind === "picture");
    credits = (ESTIMATED_CREDITS["studio.brief"] ?? 1) + (await estimateStudioImages({ model, aspectRatio: ratio, count: i.variantCount })).credits;
    // A designed post sets its own words on every shape, so a look made of words does not stop the other shapes.
    settings = { model, aspect_ratio: ratio, variant_count: i.variantCount, ...(design && { design }), also: askedVersions(main, also, { kind: "picture", count: 1, drawn: { ratio, madeOfWords: !design && (look?.rendersText ?? false) } }) ?? [] };
  } else {
    const slides = Math.min(idea.slides ?? 5, mostSlides(d.platforms));
    credits = ESTIMATED_CREDITS["carousel.outline"] ?? 1;
    settings = { slide_count: slides, also: askedVersions(main, also, { kind: "slides", count: slides }) ?? [] };
  }
  await assertBalance(ctx, credits);
  await refuseIfAiPaused(ctx);
  const r = started(ctx, await createAdminClient().rpc("start_create_post", { p_org: ctx.orgId, p_user: ctx.user.id, p_draft: d.id, p_idea: i.idea, p_settings: settings as Json }));
  // Without a job it waits its turn; the worker starts it.
  if (r.kind && r.job_id) await queue(ctx, r.kind, r.job_id, r.row_id);
  revalidatePath("/create");
  return { draftId: r.row_id };
});

/** Something to remember for every later post of this brand, typed by a person. Free. */
export const addLessonAction = withOrgAction({ ...CREATE, input: z.object({ brandId: z.string().uuid(), text: z.string().trim().min(4, "Write a few words.").max(160) }).strict() }, async (ctx, i) => {
  const { data, error } = await createAdminClient().rpc("remember_lesson", { p_org: ctx.orgId, p_brand: i.brandId, p_lesson: i.text, p_source: "added", p_user: ctx.user.id });
  if (error) {
    if (error.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
    ctx.log.error("could not remember", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not save that. Please try again.", 500);
  }
  if (!data) throw new AppError("VALIDATION_ERROR", "Write a few words.", 400);
  revalidatePath("/create");
  return { id: data };
});

/** Forget one thing that was remembered. */
export const forgetLessonAction = withOrgAction({ ...CREATE, input: z.object({ id: z.string().uuid() }).strict() }, async (ctx, i) => {
  // RLS: only a row of the caller's own workspace is visible; the server then removes it.
  const { data } = await ctx.supabase.from("brand_lessons").select("id").eq("id", i.id).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That is not there any more.", 404);
  const { error } = await createAdminClient().from("brand_lessons").delete().eq("id", i.id).eq("org_id", ctx.orgId);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not forget it. Please try again.", 500);
  revalidatePath("/create");
  return { id: i.id };
});

/** A conversation may be renamed, pinned or removed by whoever started it, and by an owner or admin. */
async function ownThread(ctx: OrgContext, draftId: string) {
  const d = await loadDraft(ctx, draftId);
  const thread = d.thread_id ?? d.id;
  const root = d.id === thread ? d : await loadDraft(ctx, thread).catch(() => d);
  if (root.created_by !== ctx.user.id && ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only the person who started this chat, or an admin, can change it.", 403);
  return { thread, root };
}

export const updateCreateChatAction = withOrgAction(
  { ...CREATE, input: z.object({ draftId: z.string().uuid(), title: z.string().trim().min(1).max(120).optional(), pinned: z.boolean().optional() }).strict() },
  async (ctx, i) => {
    const { root } = await ownThread(ctx, i.draftId);
    const { error } = await createAdminClient()
      .from("create_drafts")
      .update({ ...(i.title !== undefined && { title: i.title }), ...(i.pinned !== undefined && { pinned: i.pinned }) })
      .eq("id", root.id)
      .eq("org_id", ctx.orgId);
    if (error) throw new AppError("INTERNAL_ERROR", "Could not save that. Please try again.", 500);
    revalidatePath("/create");
    return { id: root.id };
  },
);

/** Removes a conversation from the list. Posts that were saved, and the pictures and videos in the studios, are kept. */
export const deleteCreateChatAction = withOrgAction({ ...CREATE, input: z.object({ draftId: z.string().uuid() }).strict() }, async (ctx, i) => {
  const { thread } = await ownThread(ctx, i.draftId);
  const admin = createAdminClient();
  const mineToo = `id.eq.${thread},thread_id.eq.${thread}`;
  const busy = await admin.from("create_drafts").select("id", { count: "exact", head: true }).eq("org_id", ctx.orgId).or(mineToo).in("status", ["thinking", "making"]);
  if (busy.count) throw new AppError("VALIDATION_ERROR", "Something is still being made here. Wait for it, or press Stop first.", 400);
  const { error } = await admin.from("create_drafts").delete().eq("org_id", ctx.orgId).or(mineToo);
  if (error) {
    ctx.log.error("could not delete a chat", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not delete it. Please try again.", 500);
  }
  revalidatePath("/create");
  return { id: thread };
});

/** Stop what is being made from this request. What is already made is kept, and only that was paid for. */
export const stopMakingAction = withOrgAction({ ...CREATE, input: z.object({ draftId: z.string().uuid() }).strict() }, async (ctx, i) => {
  const d = await loadDraft(ctx, i.draftId);
  const { data, error } = await createAdminClient().rpc("stop_work", { p_org: ctx.orgId, p_draft: d.id });
  if (error) {
    if (error.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
    ctx.log.error("could not stop", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not stop it. Please try again.", 500);
  }
  revalidatePath("/create");
  return { result: data };
});
