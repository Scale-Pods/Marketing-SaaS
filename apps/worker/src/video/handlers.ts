import sharp from "sharp";
import {
  AppError,
  CAROUSEL_SIZE,
  buildShotPrompt,
  carouselOutlineSchema,
  estimateVideo,
  fitWords,
  videoCostModel,
  getVideoType,
  isVoice,
  DEFAULT_VOICE,
  slideSeconds,
  usdToVideoCredits,
  type CarouselSlide,
  type ShotSeconds,
} from "@growth-os/shared";
import { VERSION_TOKENS, buildStoryboardPrompt, generateJson, runVideo, validateStoryboard, type GatewayDeps, type Spend, type VideoDeps } from "@growth-os/ai";
import type { Handler, Logger } from "../runner";
import { alsoFor, writtenVersions } from "../versions";
import type { ObjectStore } from "../r2";
import type { BrowserPool } from "../render/browser";
import type { CarouselRenderer } from "../render/carousel";
import { carouselTheme, type CarouselTheme } from "../render/theme";
import { assembleVideo, outputSize, type AssembleShot } from "./assemble";
import type { Tools } from "./ffmpeg";
import { overlayPng } from "./overlay";
import type { VideoOutputs, VideoRow, VideoShotRow, VideoStore } from "./store";

interface Common {
  store: VideoStore;
  log: Logger;
}
interface MediaDeps extends Common {
  objects: ObjectStore;
  pool: BrowserPool;
  tools: Tools;
  fontsDir: string;
  video: VideoDeps;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Stored files: a failed write is retried (a clip that was paid for must not be lost to a hiccup). */
async function put(objects: ObjectStore, key: string, body: Buffer, type: string): Promise<void> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      await objects.put(key, body, type);
      return;
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

async function logoPngFor(store: VideoStore, objects: ObjectStore, orgId: string, brandId: string, log: Logger): Promise<Buffer | null> {
  const key = await store.logoKey(orgId, brandId);
  if (!key) return null;
  try {
    // Re-encoded through sharp: whatever was uploaded, the page only ever sees a plain PNG.
    return await sharp(await objects.get(key), { failOn: "error" }).resize({ width: 600, height: 240, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch {
    log.warn("brand logo could not be read; rendering without it");
    return null;
  }
}

/** A plain script read aloud over a carousel-based video, built from the slides' own words (no AI call). */
export function scriptFromOutline(slides: CarouselSlide[]): string {
  const bits: string[] = [];
  for (const s of slides) {
    if (s.type === "cover") bits.push(`${s.headline.replace(/\n/g, " ")}.`, s.subhead && `${s.subhead.replace(/\.$/, "")}.`);
    else if (s.type === "step") bits.push(`${s.heading.replace(/\n/g, " ")}.`, ...s.items.map((i) => `${i.heading}${i.body ? `: ${i.body.replace(/\.$/, "")}` : ""}.`));
    else if (s.type === "stat") bits.push(`${s.value} ${s.label.replace(/\.$/, "")}.`);
    else bits.push(`${s.headline.replace(/\n/g, " ")}.`, `${s.action.replace(/\.$/, "")}.`);
  }
  return bits.filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 1500);
}

const defaultMusicPrompt = (topic: string) => `Calm, modern instrumental background music that matches the mood of a short video about: ${topic.slice(0, 120)}`;

// ---------------------------------------------------------------------------------------------------------------------
// video.storyboard (about 1 credit): the AI writes the shots, the on-screen words, the caption and the voiceover script.
// ---------------------------------------------------------------------------------------------------------------------
export function videoStoryboardHandler(d: Common & { gateway: GatewayDeps; model: string }): Handler {
  return async ({ job }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const v = await d.store.getByJob(job.id, job.org_id);
    if (!v || v.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The video could not be found.", 404);
    if (v.status !== "drafting") return { output: { videoJobId: v.id, skipped: true } };
    try {
      const type = getVideoType(v.video_type);
      if (!type) throw new AppError("VALIDATION_ERROR", "That video type is no longer available.", 400);
      const input = (job.input_ref ?? {}) as { shot_count?: unknown; seconds?: unknown };
      const shotCount = clamp(Math.round(Number(input.shot_count) || type.defaultShots), 1, 6);
      const seconds = ([4, 6, 8].includes(Number(input.seconds)) ? Number(input.seconds) : type.defaultSeconds) as ShotSeconds;
      const request = await d.store.request(v);
      const ctx = { ...(await d.store.loadBrandContext(job.org_id, job.brand_id)), given: request?.given };
      const also = alsoFor(v.versions ?? []);
      const prompt = buildStoryboardPrompt(ctx, { topic: v.topic, platform: v.platform, also, type, shotCount, seconds, voiceover: v.voiceover, request: request?.text });
      const res = await generateJson(d.gateway, {
        orgId: job.org_id,
        userId: job.created_by,
        jobId: job.id,
        model: d.model,
        system: prompt.system,
        user: prompt.user,
        maxOutputTokens: 2500 + also.length * VERSION_TOKENS,
        validate: (x) => validateStoryboard(x, { shotCount, seconds, voiceover: v.voiceover, also }, ctx),
      });
      const sb = res.data;
      const shots: VideoShotRow[] = sb.shots.map((s, idx) => {
        const built = buildShotPrompt({ scene: s.scene, type, colors: ctx.colors });
        return { idx, seconds: s.seconds, scene: s.scene, prompt: built.prompt, negative: built.negative, on_screen_text: s.onScreenText, status: "pending", clip_path: null, cost_usd: null, error: null };
      });
      await d.store.saveStoryboard(v.id, job.org_id, {
        shots,
        copy: { title: sb.title, ...fitWords({ body: sb.caption, hashtags: sb.hashtags }, v.platform) },
        versions: writtenVersions(v.versions ?? [], sb.versions, ctx),
        voiceScript: sb.voiceoverScript,
        musicPrompt: defaultMusicPrompt(v.topic),
      });
      return { output: { videoJobId: v.id, shots: shots.length }, costCredits: res.credits };
    } catch (e) {
      await d.store.fail(v.id, job.org_id, e instanceof AppError ? e.message : "The storyboard could not be written. Nothing was charged. Please try again.");
      throw e;
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// video.generate (paid): audio first (cheap, so a failure shows early), then every shot that is not done yet, one after
// another. Each shot is saved as soon as it finishes. Then the shots are joined. A failed run keeps what it finished and
// charges only for that; a later run makes only what is missing.
// ---------------------------------------------------------------------------------------------------------------------
export function videoGenerateHandler(d: MediaDeps): Handler {
  return async ({ job, heartbeat, stopIfAsked }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const v = await d.store.getByJob(job.id, job.org_id);
    if (!v || v.brand_id !== job.brand_id || v.mode !== "clips") throw new AppError("NOT_FOUND", "The video could not be found.", 404);
    if (v.status !== "generating" || v.job_id !== job.id) return { output: { videoJobId: v.id, skipped: true } };
    if (!v.engine || !v.resolution) throw new AppError("VALIDATION_ERROR", "This video has no engine chosen.", 400);
    const engine = v.engine;
    const resolution = v.resolution;
    const ratio = v.aspect_ratio === "16:9" ? "16:9" : "9:16";
    const folder = `org/${v.org_id}/brand/${v.brand_id}/video/${v.id}`;
    // A shot left 'generating' by a run that died is simply a shot that still has to be made.
    const type = getVideoType(v.video_type);
    if (!type) throw new AppError("VALIDATION_ERROR", "That video type is no longer available.", 400);
    const brandCtx = await d.store.loadBrandContext(job.org_id, job.brand_id);
    // The final prompt is rebuilt from the scene every run, so edits to a scene (or the brand's colours) always count.
    const shots: VideoShotRow[] = v.shots.map((s) => {
      const built = buildShotPrompt({ scene: s.scene || s.prompt, type, colors: brandCtx.colors });
      return { ...s, status: s.status === "generating" ? "pending" : s.status, prompt: built.prompt, negative: built.negative };
    });
    const audio = { ...v.audio };
    const total = shots.length;
    let spendRef: Spend | null = null;

    try {
      const voiceNeeded = v.voiceover && Boolean(v.voice_script) && !audio.voice_path;
      const musicNeeded = v.music && !audio.music_path;
      // The price comes from the database's cost table (the same one the screen and the billing use), not a constant.
      const rateOverride = (await d.video.costs.get(videoCostModel(engine, resolution))).usdPerUnit;
      const est = estimateVideo({ engine, resolution, shots: shots.map((s) => ({ seconds: s.seconds, status: s.status })), voiceover: voiceNeeded, music: musicNeeded, alreadySpentUsd: v.cost_usd, rateOverride });
      const done = () => shots.filter((s) => s.status === "done").length;
      const report = async (stage: string) => {
        await d.store.progress(v.id, job.org_id, { done: done(), total, stage });
        await heartbeat({ done: done(), total, stage });
      };

      let run: { usd: number; credits: number } = { usd: 0, credits: 0 };
      // Nothing left to make (a retry after a joining problem): no credits are reserved or charged.
      const needsSpend = voiceNeeded || musicNeeded || shots.some((s) => s.status !== "done");
      try {
        if (needsSpend) run = await runVideo(d.video, { orgId: job.org_id, userId: job.created_by, jobId: job.id, estimateUsd: est.totalUsd, alreadySpentUsd: v.cost_usd }, async (spend) => {
          spendRef = spend;
          if (voiceNeeded) {
            await report("voiceover");
            const wav = await spend.voice({ script: v.voice_script!, voice: v.voice_id && isVoice(v.voice_id) ? v.voice_id : DEFAULT_VOICE });
            // Its own name per run, so a new recording never writes over the take it replaces.
            audio.voice_path = `${folder}/${job.id}-voice.wav`;
            await put(d.objects, audio.voice_path, Buffer.from(wav), "audio/wav");
            delete audio.previous_voice_path;
            await d.store.saveAudio(v.id, job.org_id, audio);
          }
          if (musicNeeded) {
            await report("music");
            const m = await spend.music({ prompt: v.music_prompt || defaultMusicPrompt(v.topic) });
            audio.music_path = `${folder}/${job.id}-music.${m.ext}`;
            audio.music_ext = m.ext;
            await put(d.objects, audio.music_path, Buffer.from(m.audio), m.ext === "wav" ? "audio/wav" : "audio/mpeg");
            delete audio.previous_music_path;
            await d.store.saveAudio(v.id, job.org_id, audio);
          }
          for (const [i, shot] of shots.entries()) {
            if (shot.status === "done") continue;
            await stopIfAsked?.(); // before the next scene is paid for
            shots[i] = { ...shot, status: "generating", error: null, started_at: new Date().toISOString() };
            await d.store.saveShots(v.id, job.org_id, shots);
            await report("clips");
            const before = spend.spentUsd();
            let bytes: Uint8Array;
            try {
              bytes = await spend.clip({ engine, resolution, prompt: shot.prompt, negative: shot.negative, aspectRatio: ratio, seconds: shot.seconds }, () => void heartbeat({ done: done(), total, stage: "clips" }));
            } catch (e) {
              shots[i] = { ...shot, status: "failed", error: e instanceof AppError ? e.message : "This shot could not be made." };
              await d.store.saveShots(v.id, job.org_id, shots);
              throw e;
            }
            const path = `${folder}/${job.id}-shot-${shot.idx}.mp4`;
            await put(d.objects, path, Buffer.from(bytes), "video/mp4");
            shots[i] = { ...shot, status: "done", clip_path: path, previous_clip_path: null, cost_usd: Math.round((spend.spentUsd() - before) * 1e4) / 1e4, error: null };
            await d.store.saveShots(v.id, job.org_id, shots);
            await report("clips");
          }
          return null;
        });
      } catch (e) {
        // Paid shots were kept and charged by runVideo; remember what this run cost.
        const usd = spendRef ? (spendRef as Spend).spentUsd() : 0;
        if (usd > 0) await d.store.addSpend(v.id, job.org_id, usd, usdToVideoCredits(usd));
        throw e;
      }
      await d.store.addSpend(v.id, job.org_id, run.usd, run.credits);

      // All shots are made. Joining costs nothing; if it fails the shots stay saved and a new run only joins them again.
      await report("joining");
      const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
      const theme = carouselTheme(ctx, { logoPng: await logoPngFor(d.store, d.objects, job.org_id, job.brand_id, d.log), fontsDir: d.fontsDir });
      const size = outputSize(ratio, resolution);
      const parts: AssembleShot[] = [];
      for (const s of shots) {
        parts.push({ clip: await d.objects.get(s.clip_path!), seconds: s.seconds, overlay: await overlayPng(d.pool, theme, size, s.on_screen_text) });
      }
      let assembled;
      try {
        assembled = await assembleVideo({
          tools: d.tools,
          size,
          shots: parts,
          voice: audio.voice_path ? await d.objects.get(audio.voice_path) : null,
          music: audio.music_path ? { audio: await d.objects.get(audio.music_path), ext: audio.music_ext ?? "wav" } : null,
        });
      } catch (e) {
        d.log.error("joining the video failed", { job_id: job.id, error: e instanceof Error ? e.message : String(e) });
        throw new AppError("INTERNAL_ERROR", "The shots were made and are saved, but joining them into one video failed. Press Make the video again: it will not charge you for the shots again.", 500);
      }
      const outputs = await store(d, folder, job.id, assembled);
      await d.store.finish(v.id, job.org_id, outputs);
      return { output: { videoJobId: v.id, seconds: outputs.seconds }, costCredits: run.credits };
    } catch (e) {
      await d.store.fail(v.id, job.org_id, e instanceof AppError ? e.message : "The video could not be made. Anything already finished was kept.");
      throw e;
    }
  };
}

async function store(d: MediaDeps, folder: string, jobId: string, a: { video: Buffer; thumb: Buffer; seconds: number; width: number; height: number }): Promise<VideoOutputs> {
  const video_path = `${folder}/${jobId}-final.mp4`;
  const thumb_path = `${folder}/${jobId}-thumb.jpg`;
  await put(d.objects, video_path, a.video, "video/mp4");
  await put(d.objects, thumb_path, a.thumb, "image/jpeg");
  return { video_path, thumb_path, seconds: a.seconds, width: a.width, height: a.height };
}

// ---------------------------------------------------------------------------------------------------------------------
// video.motion (free of AI): the carousel's slides, animated and joined, with an optional voiceover and music bed.
// ---------------------------------------------------------------------------------------------------------------------
export function videoMotionHandler(d: MediaDeps & { renderer: CarouselRenderer }): Handler {
  return async ({ job, heartbeat, stopIfAsked }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const v = await d.store.getByJob(job.id, job.org_id);
    if (!v || v.brand_id !== job.brand_id || v.mode !== "motion") throw new AppError("NOT_FOUND", "The video could not be found.", 404);
    if (v.status !== "generating" || v.job_id !== job.id) return { output: { videoJobId: v.id, skipped: true } };
    const folder = `org/${v.org_id}/brand/${v.brand_id}/video/${v.id}`;
    try {
      const car = v.carousel_job_id ? await d.store.carousel(v.carousel_job_id, job.org_id) : null;
      if (!car || car.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The carousel for this video could not be found.", 404);
      const parsed = carouselOutlineSchema.safeParse(car.outline);
      if (!parsed.success) throw new AppError("VALIDATION_ERROR", `The slides cannot be made into a video: ${parsed.error.issues[0]?.message ?? "the outline is not valid"}.`, 400);
      const slides = parsed.data;

      const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
      const theme: CarouselTheme = carouselTheme(ctx, { logoPng: await logoPngFor(d.store, d.objects, job.org_id, job.brand_id, d.log), fontsDir: d.fontsDir });
      const size = CAROUSEL_SIZE[car.aspect_ratio];

      await d.store.progress(v.id, job.org_id, { done: 0, total: slides.length, stage: "slides" });
      const rendered = await d.renderer.render({
        outline: slides,
        theme,
        size,
        exports: ["png", "mp4"],
        joined: true,
        onProgress: async (done, total, stage, part) => {
          await stopIfAsked?.();
          await d.store.progress(v.id, job.org_id, { done, total, stage, ...(part !== undefined && { part }) });
          await heartbeat({ done, total, stage, ...(part !== undefined && { part }) });
        },
      });

      // Voiceover and music are the only paid parts of a motion video, and only when chosen.
      let voice: Buffer | null = null;
      let music: { audio: Buffer; ext: "wav" | "mp3" } | null = null;
      let spendRef: Spend | null = null;
      let paid = { usd: 0, credits: 0 };
      if (v.voiceover || v.music) {
        const script = v.voice_script || scriptFromOutline(slides);
        const est = estimateVideo({ engine: "gemini-omni-1.2-flash", resolution: "720p", shots: [], voiceover: v.voiceover, music: v.music, alreadySpentUsd: v.cost_usd });
        try {
          paid = await runVideo(d.video, { orgId: job.org_id, userId: job.created_by, jobId: job.id, estimateUsd: est.totalUsd, alreadySpentUsd: v.cost_usd }, async (spend) => {
            spendRef = spend;
            if (v.voiceover) voice = Buffer.from(await spend.voice({ script, voice: v.voice_id && isVoice(v.voice_id) ? v.voice_id : DEFAULT_VOICE }));
            if (v.music) {
              const m = await spend.music({ prompt: v.music_prompt || defaultMusicPrompt(v.topic) });
              music = { audio: Buffer.from(m.audio), ext: m.ext };
            }
            return null;
          });
          await d.store.addSpend(v.id, job.org_id, paid.usd, paid.credits);
        } catch (e) {
          const usd = spendRef ? (spendRef as Spend).spentUsd() : 0;
          if (usd > 0) await d.store.addSpend(v.id, job.org_id, usd, usdToVideoCredits(usd));
          throw e;
        }
      }

      await stopIfAsked?.();
      await d.store.progress(v.id, job.org_id, { done: slides.length, total: slides.length, stage: "joining" });
      await heartbeat({ done: slides.length, total: slides.length, stage: "joining" });
      const shots: AssembleShot[] = rendered.slides.map((s, i) => ({ clip: s.mp4!, seconds: slideSeconds(slides[i]!), overlay: null }));
      let assembled;
      try {
        assembled = await assembleVideo({ tools: d.tools, size, shots, voice, music });
      } catch (e) {
        d.log.error("joining the video failed", { job_id: job.id, error: e instanceof Error ? e.message : String(e) });
        throw new AppError("INTERNAL_ERROR", "The slides were rendered but joining them into one video failed. Please try again.", 500);
      }
      const outputs = await store(d, folder, job.id, assembled);
      await d.store.finish(v.id, job.org_id, outputs);
      return { output: { videoJobId: v.id, seconds: outputs.seconds }, costCredits: paid.credits };
    } catch (e) {
      await d.store.fail(v.id, job.org_id, e instanceof AppError ? e.message : "The video could not be made. Nothing was charged. Please try again.");
      throw e;
    }
  };
}

export type { VideoRow };
