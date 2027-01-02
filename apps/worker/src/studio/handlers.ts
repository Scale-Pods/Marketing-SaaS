import { AppError, MAX_IMAGE_SIDE, OWN_LOOK_ID, buildImagePrompt, cleanPosterLine, finishedDesign, fitWords, isDesignLayout, keepPictures, getStudioStyle, ownLookStyle, styleFromPreset, versionShape, type DesignWords, type OwnLook, type PlatformVersion, type PostDesign, type StudioRatio, type StudioStyle } from "@growth-os/shared";
import {
  buildPictureChangePrompt,
  buildStudioBriefPrompt,
  findUnapprovedStatistics,
  VERSION_TOKENS,
  generateJson,
  runImages,
  validateStudioBrief,
  type GatewayDeps,
  type ImageBytes,
  type ImageDeps,
} from "@growth-os/ai";
import type { StudioJob, StudioOutput, StudioSlide } from "@growth-os/db";
import type { Handler, Logger } from "../runner";
import type { ObjectStore } from "../r2";
import { removeUnapprovedStatistics } from "../research/clean";
import { alsoFor, writtenVersions } from "../versions";
import sharp from "sharp";
import type { Composer } from "../render/design";
import { cutImage, finishImage, thumbnail } from "./image-ops";
import type { StudioChain, StudioStore } from "./store";

interface BriefDeps {
  store: StudioStore;
  gateway: GatewayDeps;
  model: string;
  log: Logger;
  /** Batch items only: start the next step. Absent in tests that do not need it. */
  chain?: StudioChain;
}

interface GenerateDeps {
  store: StudioStore;
  images: ImageDeps;
  objects: ObjectStore;
  log: Logger;
  chain?: StudioChain;
  /** Sets the headline and logo on the artwork of a designed post. */
  compose?: Composer;
}

/**
 * The next step of a batch item. It never fails the step that just finished (that work is done and paid for):
 * a refusal (for example not enough credits for the picture) is written on the studio row for the customer to see.
 */
async function continueBatch(step: "brief" | "pictures", s: StudioJob, chain: StudioChain | undefined, store: StudioStore, log: Logger): Promise<void> {
  if (!s.auto_mode || !chain) return;
  try {
    if (step === "brief" && s.auto_mode === "images") await chain.startGenerate(s);
    else await chain.autoSave(s.id);
  } catch (e) {
    const message = e instanceof Error ? e.message : "The next step could not be started.";
    log.warn("batch step not continued", { studio_job_id: s.id, step, error: message });
    await store.note(s.id, s.org_id, step === "brief" && s.auto_mode === "images" ? `The caption is ready but the picture was not started: ${message}` : `Not saved to content: ${message}`);
  }
}

/** The shapes the pictures are also cut to, for the other platforms. */
const otherShapes = (versions: readonly PlatformVersion[], drawn: StudioRatio): StudioRatio[] => [...new Set(versions.flatMap((v) => (v.aspect_ratio && v.aspect_ratio !== drawn ? [v.aspect_ratio] : [])))];

/** The look for a studio job: a built-in one, or one the workspace saved. */
async function lookFor(store: StudioStore, s: StudioJob): Promise<StudioStyle> {
  const builtIn = getStudioStyle(s.style_id);
  if (builtIn) return builtIn;
  const own = await store.workspaceLook(s.org_id, s.style_id);
  if (!own) throw new AppError("VALIDATION_ERROR", "That look is no longer available. Choose another one.", 400);
  return styleFromPreset({ ...own, style_key: own.id, default_ratio: "1:1" });
}

/** The words for the picture, with anything that states an unapproved figure taken out. */
function approved(words: DesignWords, ctx: Parameters<typeof findUnapprovedStatistics>[1], hook: string): DesignWords {
  const safe = (t: string) => (findUnapprovedStatistics(t, ctx).length ? "" : t);
  const headline = safe(words.headline) || safe(hook.split(" ").slice(0, 6).join(" ")) || words.eyebrow;
  return {
    eyebrow: safe(words.eyebrow),
    headline,
    accent: headline.includes(words.accent) ? words.accent : "",
    subline: safe(words.subline),
    points: words.points.map(safe).filter(Boolean),
    button: safe(words.button),
  };
}

function studioIdFrom(input: unknown): { studioJobId: string; slide: number | null } {
  const i = (input ?? {}) as { studio_job_id?: unknown; slide?: unknown };
  if (typeof i.studio_job_id !== "string") throw new AppError("VALIDATION_ERROR", "This job has no studio job.", 400);
  return { studioJobId: i.studio_job_id, slide: typeof i.slide === "number" ? i.slide : null };
}

/**
 * studio.brief: the model writes the caption and a plain, photographable SUBJECT. Code then adds the look's art
 * direction and the brand palette, so the look cannot be paraphrased away. Nothing is generated or charged for
 * images here: the customer reviews and can edit the prompt first.
 */
export function studioBriefHandler(d: BriefDeps): Handler {
  return async ({ job }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    // The studio row was created together with this job: find it by the job id, inside this job's workspace.
    const s = await d.store.getStudioByJob(job.id, job.org_id);
    if (!s || s.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The studio job could not be found.", 404);
    if (s.status !== "drafting") return { output: { studioJobId: s.id, skipped: true } };

    try {
      const request = await d.store.request(s);
      const ctx = { ...(await d.store.loadBrandContext(job.org_id, job.brand_id)), given: request?.given };
      // A look of their own: the AI puts it into art direction, unless an example picture is all there is to go by.
      const own = s.style_id === OWN_LOOK_ID;
      const ratio = s.aspect_ratio as StudioRatio;
      const picture = s.reference_media_path ? s.reference_use : null;
      const hasPicture = picture === "look";
      const typed = s.look?.text?.trim() ?? "";
      const askLook = own && (typed !== "" || !hasPicture);
      const known = own ? ownLookStyle({}, hasPicture) : await lookFor(d.store, s);
      // A designed post: the layout was chosen with it, and the words are written now.
      const layout = s.post_type === "single" && isDesignLayout((s.design as { layout?: unknown } | null)?.layout) ? (s.design as unknown as PostDesign).layout : null;
      const also = alsoFor(s.versions ?? []);
      const slides = s.post_type === "carousel" ? (s.slide_count ?? 5) : 0;
      const prompt = buildStudioBriefPrompt(ctx, {
        topic: s.topic,
        platform: s.platform,
        postType: s.post_type,
        slideCount: slides,
        also,
        styleLabel: known?.label ?? "",
        rendersText: known?.rendersText ?? false,
        ownLook: askLook ? { text: typed, hasPicture } : null,
        sourceText: await d.store.sourceText(s),
        request: request?.text,
        showsPicture: picture === "show",
        design: layout !== null,
      });
      const res = await generateJson(d.gateway, {
        orgId: job.org_id,
        userId: job.created_by,
        jobId: job.id,
        model: request?.model ?? d.model,
        system: prompt.system,
        user: prompt.user,
        maxOutputTokens: (slides ? 2500 : 1200) + also.length * VERSION_TOKENS + (askLook ? 300 : 0) + (layout ? 300 : 0),
        validate: (v) => validateStudioBrief(v, slides, { also, look: askLook, design: layout !== null }),
      });
      const b = res.data;
      const look: OwnLook = askLook ? { ...(typed ? { text: typed } : {}), ...b.look } : {};
      const found = askLook ? ownLookStyle(look, hasPicture) : known;
      if (!found) throw new AppError("PROVIDER_ERROR", "The look could not be worked out. Nothing was charged. Please try again.", 502);
      // The words of a designed post are set by us, so its artwork never carries any.
      const style = layout ? { ...found, rendersText: false } : found;

      // Approved facts only: invented statistics are cut from the copy, and a poster line carrying one is dropped.
      const clean = (t: string) => removeUnapprovedStatistics(t, ctx);
      const safeLine = (t: string) => (findUnapprovedStatistics(t, ctx).length ? "" : cleanPosterLine(t));
      const posterLine = style.rendersText ? safeLine(b.poster_line || b.hook) : "";

      // A picture made of words is not cut: the words would be lost. For a described look that is known only now.
      const asked = (s.versions ?? []).map((v) => (v.aspect_ratio ? { ...v, aspect_ratio: versionShape(v.platform, ratio, style.rendersText) } : v));
      const prompted = (subject: string, line: string) =>
        buildImagePrompt({ subject, style, colors: ctx.colors, posterLine: line, reference: picture, willBeCut: !layout && otherShapes(asked, ratio).length > 0, forDesign: layout !== null });

      const studioSlides: StudioSlide[] = b.slides.map((sl, idx) => {
        const line = style.rendersText ? safeLine(sl.poster_line || sl.title) : "";
        return {
          idx,
          title: clean(sl.title),
          caption: clean(sl.caption),
          subject: sl.subject,
          image_prompt: prompted(sl.subject, line),
          status: "pending",
          error: null,
          output: null,
        };
      });

      await d.store.saveBrief(s.id, job.org_id, {
        copy: fitWords({ hook: clean(b.hook), body: clean(b.body), hashtags: b.hashtags, cta: clean(b.cta) }, s.platform),
        subject: b.subject,
        poster_line: posterLine,
        image_prompt: prompted(b.subject, posterLine),
        slides: studioSlides,
        versions: writtenVersions(asked, b.versions, ctx),
        look,
        ...(layout && b.design && { design: { layout, ...approved(b.design, ctx, clean(b.hook)) } }),
      });
      await continueBatch("brief", s, d.chain, d.store, d.log);
      return { output: { studioJobId: s.id }, costCredits: res.credits };
    } catch (e) {
      await d.store.fail(s.id, job.org_id, e instanceof AppError ? e.message : "The brief could not be written. Nothing was charged. Please try again.");
      throw e;
    }
  };
}

/**
 * studio.generate: makes the images (variants of one post, every carousel slide, or one slide again), crops each
 * to the exact ratio, stamps the brand's logo, stores original + branded + preview in R2 under the brand's folder,
 * and charges only for the images actually made. One reservation per job, so a dead worker's credits are returned.
 */
export function studioGenerateHandler(d: GenerateDeps): Handler {
  return async ({ job, heartbeat, stopIfAsked }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const { studioJobId, slide } = studioIdFrom(job.input_ref);
    const s = await d.store.getStudio(studioJobId, job.org_id);
    if (!s || s.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The studio job could not be found.", 404);
    if (s.status !== "generating" || s.job_id !== job.id) return { output: { studioJobId: s.id, skipped: true } };

    const ratio = s.aspect_ratio as StudioRatio;
    const folder = `org/${s.org_id}/brand/${s.brand_id}/studio/${s.id}`;
    // One more picture from one that is there, changed as asked.
    const change = (job.input_ref as { change?: { note?: string; from?: number } } | null)?.change;
    const from = change ? s.outputs[change.from ?? -1] : undefined;
    // A post that already has pictures keeps them whatever happens to the next one.
    const kept = s.post_type === "single" ? (s.outputs ?? []) : [];
    const fail = async (message: string) =>
      kept.length > 0 ? d.store.finish(s.id, job.org_id, { status: "done", error_message: message, add_credits: 0 }) : d.store.fail(s.id, job.org_id, message);
    // Carries the storage service's own error name (AccessDenied, NoSuchBucket ...), so it can be acted on.
    const storageFailed = (what: string) => (e: unknown): never => {
      if (e instanceof AppError) throw e;
      const name = e instanceof Error ? e.name : "error";
      const cause = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : "unknown";
      d.log.error(`file storage write failed: ${cause}`, { job_id: job.id });
      throw new AppError("INTERNAL_ERROR", `${what} (${name}). Nothing was charged. Please tell your workspace owner.`, 503, { cause });
    };

    const design = s.post_type === "single" ? finishedDesign(s.design) : null;
    if (design && !d.compose) throw new AppError("INTERNAL_ERROR", "Designed posts cannot be drawn here.", 500);
    const brand = design ? await d.store.loadBrandContext(job.org_id, job.brand_id) : null;
    const logoBytes = () => d.store.logoKey(s.org_id, s.brand_id).then((k) => (k ? d.objects.get(k).catch(() => null) : null));

    /** One artwork made into the files of a post: its own shape, and the other platforms' shapes. */
    const filesOf = async (data: Uint8Array, name: string, logo: Buffer | null): Promise<StudioOutput> => {
      const made = async (shape: StudioRatio) => {
        const image = await d.compose!({ design: design!, ratio: shape, art: data, brand: brand!, logo });
        const size = await sharp(image).metadata();
        return { image, thumb: await thumbnail(image), width: size.width ?? 0, height: size.height ?? 0 };
      };
      const f = design
        ? await made(ratio).then(async (m) => ({
            stamped: m.image,
            // the artwork is kept whole: every shape and every change of words starts from it
            raw: await sharp(data).rotate().resize({ width: MAX_IMAGE_SIDE, height: MAX_IMAGE_SIDE, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 92, mozjpeg: true }).toBuffer(),
            thumb: m.thumb,
            width: m.width,
            height: m.height,
            stamped_ok: Boolean(logo),
          }))
        : await finishImage(data, ratio, logo);
      const out: StudioOutput = {
        path: `${folder}/${name}.jpg`,
        raw_path: `${folder}/${name}-raw.jpg`,
        thumb_path: `${folder}/${name}-thumb.jpg`,
        width: f.width,
        height: f.height,
        stamped: f.stamped_ok,
      };
      await Promise.all([
        d.objects.put(out.path, f.stamped, "image/jpeg"),
        d.objects.put(out.raw_path, f.raw, "image/jpeg"),
        d.objects.put(out.thumb_path, f.thumb, "image/jpeg"),
      ]).catch(storageFailed("The picture was made but could not be saved"));
      // The other platforms get the same picture in their own shape: made here, not bought again.
      for (const shape of otherShapes(s.versions ?? [], ratio)) {
        const cut = design ? await made(shape) : await cutImage(data, shape, logo);
        const base = `${folder}/${name}-${shape.replace(":", "x")}`;
        const fit = { path: `${base}.jpg`, thumb_path: `${base}-thumb.jpg`, width: cut.width, height: cut.height };
        await Promise.all([d.objects.put(fit.path, cut.image, "image/jpeg"), d.objects.put(fit.thumb_path, cut.thumb, "image/jpeg")]).catch(storageFailed("The picture was made but could not be saved"));
        await d.store.recordAsset({ orgId: s.org_id, brandId: s.brand_id, path: fit.path, sizeBytes: cut.image.length, width: cut.width, height: cut.height, userId: job.created_by });
        out.fits = { ...out.fits, [shape]: fit };
      }
      await d.store.recordAsset({ orgId: s.org_id, brandId: s.brand_id, path: out.path, sizeBytes: f.stamped.length, width: f.width, height: f.height, userId: job.created_by });
      return out;
    };

    // Only the words or the layout changed: the same artwork is set again. Nothing is bought.
    if ((job.input_ref as { compose?: unknown } | null)?.compose === true) {
      try {
        if (!design || s.outputs.length === 0) throw new AppError("VALIDATION_ERROR", "There is no picture to set the words on. Make it again.", 400);
        const logo = await logoBytes();
        const outputs: StudioOutput[] = [];
        for (const [i, o] of s.outputs.entries()) {
          await heartbeat({ done: i, total: s.outputs.length, stage: "design" });
          outputs.push(await filesOf(await d.objects.get(o.raw_path), `${job.id}-${i}`, logo));
        }
        await d.store.finish(s.id, job.org_id, { status: "done", outputs, error_message: null, add_credits: 0, unsaved: true });
        return { output: { studioJobId: s.id, composed: outputs.length } };
      } catch (e) {
        await d.store.finish(s.id, job.org_id, { status: "done", error_message: e instanceof AppError ? e.message : "The words could not be set. Your picture is as it was.", add_credits: 0 });
        throw e;
      }
    }

    // What to make: [slide index or variant number, prompt]
    const targets: { key: number; prompt: string }[] = change
      ? [{ key: 0, prompt: from && change.note ? buildPictureChangePrompt(change.note) : "" }]
      : s.post_type === "single"
        ? Array.from({ length: s.variant_count }, (_, i) => ({ key: i, prompt: s.image_prompt ?? "" }))
        : s.slides.filter((sl) => slide === null || sl.idx === slide).map((sl) => ({ key: sl.idx, prompt: sl.image_prompt }));
    if (targets.length === 0 || targets.some((t) => t.prompt.trim().length < 10)) {
      const why = change ? "The picture to change is no longer there. Choose another one." : "There is no image prompt to work from. Write the brief again.";
      await fail(why);
      throw new AppError("VALIDATION_ERROR", why, 400);
    }

    try {
      // Checked before any picture is bought: the AI service bills for pictures we then cannot save.
      await d.objects.put(`${folder}/write-check.txt`, Buffer.from("ok"), "text/plain").catch(storageFailed("File storage is not accepting new files, so no picture was made"));

      const [logo, reference] = await Promise.all([
        logoBytes(),
        // For a change the picture itself is the example: the copy without the logo, which is put on again afterwards.
        from || s.reference_media_path ? d.objects.get(from ? from.raw_path : s.reference_media_path!).then((b): ImageBytes => ({ data: b, mimeType: "image/jpeg" })) : Promise.resolve(null),
      ]);

      const slides: StudioSlide[] = s.slides.map((sl) => (targets.some((t) => t.key === sl.idx) ? { ...sl, status: "generating", error: null } : sl));
      if (s.post_type === "carousel") await d.store.saveProgress(s.id, job.org_id, { slides });

      const outputs: StudioOutput[] = [];
      let done = 0;
      let lastRefusal: string | null = null;
      let stopped = false;
      const run = await runImages(
        d.images,
        { orgId: job.org_id, userId: job.created_by, jobId: job.id, model: s.model, aspectRatio: ratio, maxImages: targets.length },
        targets.map((t) => t.prompt),
        async (generate) => {
          for (const t of targets) {
            // Stop: nothing further is drawn. What is already drawn is kept, and is all that is paid for.
            try {
              await stopIfAsked?.();
            } catch (e) {
              if (done === 0) throw e;
              stopped = true;
              for (const [i, sl] of slides.entries()) if (sl.status === "generating") slides[i] = { ...sl, status: "failed", error: "You stopped this." };
              break;
            }
            try {
              const img = await generate({ prompt: t.prompt, reference });
              if (design) await heartbeat({ done, total: targets.length, stage: "design" });
              const out = await filesOf(img.data, `${job.id}-${t.key}`, logo);
              if (s.post_type === "single") outputs.push(out);
              else {
                const i = slides.findIndex((x) => x.idx === t.key);
                slides[i] = { ...slides[i]!, status: "done", error: null, output: out };
              }
            } catch (e) {
              // One bad picture does not lose the others. Storage problems are not the customer's fault: stop the job.
              if (!(e instanceof AppError) || e.code !== "PROVIDER_ERROR") throw e;
              if (s.post_type === "carousel") {
                const i = slides.findIndex((x) => x.idx === t.key);
                slides[i] = { ...slides[i]!, status: "failed", error: e.message };
              }
              lastRefusal = e.message;
              // What the service actually answered (status and its own words) is only in the details.
              d.log.warn("one studio image failed", { job_id: job.id, key: t.key, error: e.message, detail: e.details });
            }
            done++;
            await heartbeat({ done, total: targets.length });
            if (s.post_type === "carousel") await d.store.saveProgress(s.id, job.org_id, { slides });
          }
          const made = s.post_type === "single" ? outputs.length : slides.filter((x) => targets.some((t) => t.key === x.idx) && x.status === "done").length;
          // Redoing ONE carousel slide that fails again keeps the rest of the carousel usable (and costs nothing).
          if (made === 0 && (s.post_type === "single" || slide === null)) throw new AppError("PROVIDER_ERROR", `${lastRefusal ?? "The image service did not return any images. Please try again."} Nothing was charged.`, 502);
        },
      );

      const anyFailed = s.post_type === "carousel" ? slides.some((x) => x.status === "failed") : outputs.length < targets.length;
      await d.store.finish(s.id, job.org_id, {
        status: "done",
        outputs: s.post_type === "single" ? keepPictures(kept, outputs) : undefined,
        slides: s.post_type === "carousel" ? slides : undefined,
        error_message: stopped
          ? "You stopped this. The pictures already made are kept, and only they were paid for."
          : anyFailed
            ? "Some images could not be made. You were charged only for the ones that were. You can try those again."
            : null,
        add_credits: run.credits,
        // another picture beside the ones that may already be saved
        unsaved: kept.length > 0,
      });
      // Only the first pictures of a batch item are saved by themselves; later ones are chosen by a person.
      if (kept.length === 0 && !stopped) await continueBatch("pictures", s, d.chain, d.store, d.log);
      return { output: { studioJobId: s.id, images: run.images, logoStamped: Boolean(logo) }, costCredits: run.credits };
    } catch (e) {
      await fail(e instanceof AppError ? e.message : "The images could not be made. Nothing was charged. Please try again.");
      throw e;
    }
  };
}
