"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  AppError,
  DEFAULT_ENGINE,
  DEFAULT_RESOLUTION,
  ESTIMATED_CREDITS,
  FEATURE_LEVELS,
  HASHTAG,
  MAX_SHOTS,
  ON_SCREEN_TEXT_MAX,
  SHOT_SECONDS,
  STUDIO_PLATFORMS,
  VIDEO_CEILING_USD,
  VIDEO_ENGINES,
  VIDEO_RATIOS,
  VIDEO_RESOLUTIONS,
  getVideoType,
  isVoice,
  ratePerSecond,
  allShotsMade, arrangeShots, runNeeds, storyboardProblem,
  type VideoEstimate,
} from "@growth-os/shared";
import type { VideoJob, VideoShot } from "@growth-os/db";
import { plannedSource } from "@/lib/api/planned-source";
import { alsoInput, askedVersions, editedVersions, savedPosts, versionEditsInput } from "@/lib/api/platform-versions";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { assertBalance } from "@/lib/api/studio-jobs";
import { estimateVideoRun, startVideoJob } from "@/lib/api/video-jobs";
import { deleteStudioItem } from "@/lib/api/studio-delete";

// Access: `view` sees videos and prices, `edit` changes the storyboard, makes motion videos and saves to content,
// `full` spends credits (the storyboard, AI clips, and a voiceover or music on a motion video).
const FEATURE = "video_studio";
const uuid = z.string().uuid();
const engine = z.enum(VIDEO_ENGINES);
const resolution = z.enum(VIDEO_RESOLUTIONS);
const seconds = z.union(SHOT_SECONDS.map((s) => z.literal(s)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]);
const voiceId = z.string().refine(isVoice, "Unknown voice");

async function loadVideo(ctx: OrgContext, id: string): Promise<VideoJob> {
  // RLS: only a video of the caller's own workspace is visible here.
  const { data } = await ctx.supabase.from("video_jobs").select("*").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That video was not found.", 404);
  return { ...data, estimated_usd: Number(data.estimated_usd), cost_usd: Number(data.cost_usd) } as VideoJob;
}

function checkPrice(e: (typeof VIDEO_ENGINES)[number], r: (typeof VIDEO_RESOLUTIONS)[number]) {
  if (ratePerSecond(e, r) === null) throw new AppError("VALIDATION_ERROR", `${e} does not offer ${r}. Choose a lower quality or another engine.`, 400);
}

function overLimit(est: VideoEstimate, already: number): AppError {
  return new AppError(
    "VALIDATION_ERROR",
    `This would cost about $${est.totalUsd.toFixed(2)}${already > 0 ? ` on top of the $${already.toFixed(2)} already spent on this video` : ""}, which is over the $${VIDEO_CEILING_USD} limit for one video. Use fewer or shorter shots, or a cheaper engine.`,
    400,
  );
}

/** The price of a run, before anything is spent. Free to call. */
export const estimateVideoAction = withOrgAction(
  {
    feature: FEATURE,
    level: "view",
    input: z
      .object({
        engine,
        resolution,
        shots: z.array(z.object({ seconds, status: z.string().max(20).optional() }).strict()).min(1).max(MAX_SHOTS),
        voiceover: z.boolean().default(false),
        music: z.boolean().default(false),
        videoJobId: uuid.optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    checkPrice(i.engine, i.resolution);
    const already = i.videoJobId ? (await loadVideo(ctx, i.videoJobId)).cost_usd : 0;
    const estimate = await estimateVideoRun({ ...i, alreadySpentUsd: already });
    return { estimate, ceilingUsd: VIDEO_CEILING_USD, alreadySpentUsd: already };
  },
);

/** Step 1 (about 1 credit): the AI writes the shots, the on-screen words, the caption and the voiceover script. */
export const startVideoStoryboardAction = withOrgAction(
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
        videoType: z.string().regex(/^[a-z0-9-]{1,60}$/),
        aspectRatio: z.enum(VIDEO_RATIOS).default("9:16"),
        engine: engine.optional(),
        resolution: resolution.optional(),
        shotCount: z.number().int().min(1).max(MAX_SHOTS).optional(),
        seconds: seconds.optional(),
        voiceover: z.boolean().default(false),
        voiceId: voiceId.optional(),
        music: z.boolean().default(false),
        planPostId: uuid.optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    const type = getVideoType(i.videoType);
    if (!type) throw new AppError("VALIDATION_ERROR", "That video type is not available.", 400);
    const eng = i.engine ?? type.defaultEngine ?? DEFAULT_ENGINE;
    const res = i.resolution ?? DEFAULT_RESOLUTION;
    checkPrice(eng, res);
    const count = i.shotCount ?? type.defaultShots;
    const secs = i.seconds ?? type.defaultSeconds;

    // The whole video's price, shown before anything is written. A video that could never fit the limit is refused now.
    const estimate = await estimateVideoRun({ engine: eng, resolution: res, shots: Array.from({ length: count }, () => ({ seconds: secs })), voiceover: i.voiceover, music: i.music });
    if (estimate.overCeiling) throw overLimit(estimate, 0);
    await assertBalance(ctx, ESTIMATED_CREDITS["video.storyboard"] ?? 1);

    const planned = i.planPostId ? await plannedSource(ctx, i.brandId, i.planPostId) : null;

    const r = await startVideoJob(ctx, "video.storyboard", i.brandId, {
      plan_post_id: planned?.plan_post_id,
      topic: i.topic,
      platform: i.platform,
      also: askedVersions(i.platform, i.also, { kind: "video" }),
      video_type: i.videoType,
      aspect_ratio: i.aspectRatio,
      engine: eng,
      resolution: res,
      shot_count: count,
      seconds: secs,
      voiceover: i.voiceover,
      voice_id: i.voiceId ?? (i.voiceover ? "Charon" : undefined),
      music: i.music,
      estimate_usd: estimate.totalUsd,
    });
    revalidatePath("/video-studio");
    return { ...r, storyboardCredits: ESTIMATED_CREDITS["video.storyboard"] ?? 1, videoEstimate: estimate };
  },
);

/** Edit the storyboard: scenes, lengths, on-screen words, caption, voice and music, engine and quality. Not while it is running. */
export const updateVideoStoryboardAction = withOrgAction(
  {
    feature: FEATURE,
    level: "edit",
    input: z
      .object({
        videoJobId: uuid,
        shots: z
          .array(z.object({ idx: z.number().int().min(0).max(MAX_SHOTS - 1), seconds: seconds.optional(), scene: z.string().max(900).optional(), onScreenText: z.string().max(ON_SCREEN_TEXT_MAX).optional() }).strict())
          .max(MAX_SHOTS)
          .optional(),
        // The shots to keep, by number, first to last.
        order: z.array(z.number().int().min(0).max(MAX_SHOTS - 1)).min(1).max(MAX_SHOTS).optional(),
        copy: z.object({ title: z.string().max(80).optional(), body: z.string().max(2200).optional(), hashtags: z.array(z.string().regex(HASHTAG, "Hashtags start with # and have no spaces")).max(10).optional() }).strict().optional(),
        voiceover: z.boolean().optional(),
        voiceId: voiceId.optional(),
        voiceScript: z.string().max(1500).optional(),
        music: z.boolean().optional(),
        musicPrompt: z.string().max(300).optional(),
        engine: engine.optional(),
        resolution: resolution.optional(),
        aspectRatio: z.enum(VIDEO_RATIOS).optional(),
        /** The words for the other platforms. */
        versions: versionEditsInput,
      })
      .strict(),
  },
  async (ctx, i) => {
    const v = await loadVideo(ctx, i.videoJobId);
    if (v.mode !== "clips") throw new AppError("VALIDATION_ERROR", "Only an AI clips video has a storyboard to edit.", 400);
    if (v.status === "drafting" || v.status === "generating") throw new AppError("VALIDATION_ERROR", "This video is still being worked on. Wait for it to finish.", 400);

    let shots: VideoShot[] = v.shots.map((s) => ({ ...s }));
    // A different shape means every finished clip is the wrong shape: they must all be made again.
    const reshaped = i.aspectRatio !== undefined && i.aspectRatio !== v.aspect_ratio;
    if (reshaped) shots = shots.map((s) => ({ ...s, status: "pending" as const, clip_path: null, previous_clip_path: null, error: null }));
    for (const e of i.shots ?? []) {
      const at = shots.findIndex((s) => s.idx === e.idx);
      if (at < 0) throw new AppError("VALIDATION_ERROR", "That shot does not exist.", 400);
      const cur = shots[at]!;
      const changedPicture = (e.scene !== undefined && e.scene.trim() !== cur.scene) || (e.seconds !== undefined && e.seconds !== cur.seconds);
      shots[at] = {
        ...cur,
        ...(e.scene !== undefined && { scene: e.scene.trim() }),
        ...(e.seconds !== undefined && { seconds: e.seconds as 4 | 6 | 8 }),
        ...(e.onScreenText !== undefined && { on_screen_text: e.onScreenText.trim() }),
        // A changed scene or length needs a new clip; changed words alone do not (they are added when the video is joined).
        ...(changedPicture && { status: "pending" as const, clip_path: null, previous_clip_path: null, error: null }),
      };
    }
    try {
      shots = arrangeShots(shots, i.order);
    } catch (e) {
      throw new AppError("VALIDATION_ERROR", e instanceof Error ? e.message : "That order is not possible.", 400);
    }
    const problem = storyboardProblem(shots.map((s) => ({ seconds: s.seconds, prompt: s.scene, on_screen_text: s.on_screen_text })));
    if (problem) throw new AppError("VALIDATION_ERROR", problem, 400);

    const eng = i.engine ?? v.engine ?? DEFAULT_ENGINE;
    const res = i.resolution ?? v.resolution ?? DEFAULT_RESOLUTION;
    checkPrice(eng, res);

    const patch: Partial<VideoJob> = { shots, engine: eng, resolution: res };
    if (i.aspectRatio) patch.aspect_ratio = i.aspectRatio;
    if (i.copy) patch.copy = { ...v.copy, ...i.copy };
    if (i.versions) patch.versions = editedVersions(v.versions, i.versions);
    if (i.voiceover !== undefined) patch.voiceover = i.voiceover;
    if (i.voiceId !== undefined) patch.voice_id = i.voiceId;
    if (i.voiceScript !== undefined) {
      patch.voice_script = i.voiceScript.trim() || null;
      // A new script needs a new recording.
      if (i.voiceScript.trim() !== (v.voice_script ?? "")) patch.audio = { ...v.audio, voice_path: undefined, previous_voice_path: undefined };
    }
    if (i.voiceId !== undefined && i.voiceId !== v.voice_id) patch.audio = { ...(patch.audio ?? v.audio), voice_path: undefined, previous_voice_path: undefined };
    if (i.music !== undefined) patch.music = i.music;
    if (i.musicPrompt !== undefined) {
      patch.music_prompt = i.musicPrompt.trim() || null;
      if (i.musicPrompt.trim() !== (v.music_prompt ?? "")) patch.audio = { ...(patch.audio ?? v.audio), music_path: undefined, previous_music_path: undefined };
    }

    // Studio rows are server-written (browsers have no update policy); the row was checked above with the caller's own access.
    const { error } = await createAdminClient().from("video_jobs").update(patch).eq("id", v.id).eq("org_id", ctx.orgId).in("status", ["draft_ready", "done", "failed"]);
    if (error) throw new AppError("VALIDATION_ERROR", "Could not save the change. Please try again.", 400);
    revalidatePath("/video-studio");
    return { videoJobId: v.id };
  },
);

const redo = z.union([z.object({ shot: z.number().int().min(0).max(MAX_SHOTS - 1) }).strict(), z.object({ audio: z.enum(["voice", "music"]) }).strict()]);

/**
 * Step 2 (paid): make the clips that are missing, or make one part of a finished video again (`redo`). The price is shown
 * first by estimateVideoAction; this runs exactly that.
 */
export const generateVideoAction = withOrgAction({ feature: FEATURE, level: "full", input: z.object({ videoJobId: uuid, redo: redo.optional() }).strict() }, async (ctx, i) => {
  const v = await loadVideo(ctx, i.videoJobId);
  if (v.mode !== "clips" || !v.engine || !v.resolution) throw new AppError("VALIDATION_ERROR", "This is not an AI clips video.", 400);
  if (v.status === "drafting" || v.status === "generating") throw new AppError("VALIDATION_ERROR", "This video is still being worked on. Wait for it to finish.", 400);
  checkPrice(v.engine, v.resolution);

  if (i.redo && !allShotsMade(v)) throw new AppError("VALIDATION_ERROR", "Make the whole video first, then redo one part of it.", 400);

  // Only what is missing (or being redone) is made and charged: finished shots and recordings are free.
  const estimate = await estimateVideoRun({ engine: v.engine, resolution: v.resolution, ...runNeeds(v, i.redo), alreadySpentUsd: v.cost_usd });
  if (estimate.overCeiling) throw overLimit(estimate, v.cost_usd);
  if (estimate.totalUsd > 0) await assertBalance(ctx, estimate.credits);

  // The database opens up only the redone part, and puts the old take back if the run fails.
  const part = !i.redo ? {} : "shot" in i.redo ? { redo_shot: i.redo.shot } : { redo_audio: i.redo.audio };
  const r = await startVideoJob(ctx, "video.generate", v.brand_id, { video_job_id: v.id, estimate_usd: estimate.totalUsd, ...part });
  revalidatePath("/video-studio");
  return { ...r, estimate };
});

/**
 * A motion video from a carousel's slides: animated and joined into one video. Free of AI. A voiceover or music bed is
 * the only paid part (a few cents), so choosing either needs the spend (Full) level.
 */
export const startMotionVideoAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ carouselJobId: uuid, voiceover: z.boolean().default(false), voiceId: voiceId.optional(), music: z.boolean().default(false) }).strict() },
  async (ctx, i) => {
    if ((i.voiceover || i.music) && ctx.level < FEATURE_LEVELS.full) throw new AppError("FORBIDDEN", "Adding a voiceover or music costs credits, so it needs Full access to Video Studio.", 403);
    const { data: car } = await ctx.supabase.from("carousel_jobs").select("id, brand_id, status").eq("id", i.carouselJobId).eq("org_id", ctx.orgId).maybeSingle();
    if (!car) throw new AppError("NOT_FOUND", "That carousel was not found.", 404);
    const estimate = await estimateVideoRun({ engine: DEFAULT_ENGINE, resolution: DEFAULT_RESOLUTION, shots: [], voiceover: i.voiceover, music: i.music });
    if (estimate.totalUsd > 0) await assertBalance(ctx, estimate.credits);
    const r = await startVideoJob(ctx, "video.motion", car.brand_id, { carousel_job_id: car.id, voiceover: i.voiceover, voice_id: i.voiceId ?? (i.voiceover ? "Charon" : undefined), music: i.music });
    revalidatePath("/video-studio");
    return { ...r, estimate };
  },
);

/** Keep it: a finished video becomes a ready post for each platform. */
export const saveVideoToContentAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ videoJobId: uuid }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("save_video_to_content", { p_video: i.videoJobId });
  if (error) throw new AppError(error.code === "42501" ? "FORBIDDEN" : "VALIDATION_ERROR", error.message, error.code === "42501" ? 403 : 400);
  revalidatePath("/video-studio");
  revalidatePath("/review");
  return savedPosts(ctx, "video_jobs", i.videoJobId, data as string);
});

/** Remove a video for good. Its files go too, unless a copy saved to the content library still uses them. */
export const deleteVideoAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ videoJobId: uuid }).strict() }, async (ctx, i) => {
  const v = await loadVideo(ctx, i.videoJobId);
  const done = await deleteStudioItem(ctx, { kind: "video", id: v.id, brandId: v.brand_id, contentItemId: v.content_item_id });
  revalidatePath("/video-studio");
  return done;
});

/** Stop a video that is being made. Scenes already filmed are kept; no further one is started. */
export const stopVideoAction = withOrgAction({ feature: FEATURE, level: "full", input: z.object({ videoJobId: uuid }).strict() }, async (ctx, i) => {
  const v = await loadVideo(ctx, i.videoJobId);
  const { data, error } = await createAdminClient().rpc("stop_work", { p_org: ctx.orgId, p_video: v.id });
  if (error) {
    if (error.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
    ctx.log.error("could not stop a video", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not stop it. Please try again.", 500);
  }
  revalidatePath("/video-studio");
  revalidatePath("/create");
  return { result: data };
});
