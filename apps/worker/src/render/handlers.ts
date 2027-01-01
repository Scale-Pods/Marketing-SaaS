import sharp from "sharp";
import { AppError, CAROUSEL_SIZE, carouselOutlineSchema, fitWords, type CarouselExport, type CarouselSlide } from "@growth-os/shared";
import { VERSION_TOKENS, buildCarouselOutlinePrompt, findUnapprovedStatistics, generateJson, validateCarouselOutline, type GatewayDeps } from "@growth-os/ai";
import type { Handler, Logger } from "../runner";
import type { ObjectStore } from "../r2";
import { removeUnapprovedStatistics } from "../research/clean";
import { alsoFor, writtenVersions } from "../versions";
import type { CarouselRenderer } from "./carousel";
import type { CarouselOutputs, CarouselStore } from "./store";
import { carouselTheme } from "./theme";

interface OutlineDeps {
  store: CarouselStore;
  gateway: GatewayDeps;
  model: string;
  log: Logger;
}

interface RenderDeps {
  store: CarouselStore;
  renderer: CarouselRenderer;
  objects: ObjectStore;
  fontsDir: string;
  log: Logger;
}

/** Remove invented figures from one short slide line (a headline cannot lose a whole sentence, so only the token goes). */
function stripTokens(text: string, bad: string[]): string {
  let t = text;
  for (const b of bad) t = t.split(b).join("");
  return t.replace(/[ \t]{2,}/g, " ").replace(/ +([.,!?])/g, "$1").trim();
}

/**
 * carousel.outline (about 1 credit): the AI drafts the slides and the caption. A big-number slide survives only when
 * its number is an approved fact; other invented figures are removed. The customer reviews and edits before rendering.
 */
export function carouselOutlineHandler(d: OutlineDeps): Handler {
  return async ({ job }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const c = await d.store.getByJob(job.id, job.org_id);
    if (!c || c.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The carousel could not be found.", 404);
    if (c.status !== "drafting") return { output: { carouselJobId: c.id, skipped: true } };
    try {
      const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
      const also = alsoFor(c.versions ?? []);
      const prompt = buildCarouselOutlinePrompt(ctx, { topic: c.topic, platform: c.platform, also, slideCount: c.slide_count, sourceText: await d.store.sourceText(c) });
      const res = await generateJson(d.gateway, {
        orgId: job.org_id,
        userId: job.created_by,
        jobId: job.id,
        model: d.model,
        system: prompt.system,
        user: prompt.user,
        maxOutputTokens: 3000 + also.length * VERSION_TOKENS,
        validate: (v) => validateCarouselOutline(v, c.slide_count, ctx, also),
      });
      const clean = (t: string) => stripTokens(t, findUnapprovedStatistics(t, ctx));
      const slides: CarouselSlide[] = res.data.slides.map((s) => {
        switch (s.type) {
          case "cover":
            return { ...s, eyebrow: clean(s.eyebrow), headline: clean(s.headline) || s.headline, subhead: clean(s.subhead) };
          case "step":
            return { ...s, heading: clean(s.heading) || s.heading, items: s.items.map((i) => ({ heading: clean(i.heading) || i.heading, body: clean(i.body) })) };
          case "cta":
            return { ...s, headline: clean(s.headline) || s.headline };
          default:
            return s; // a stat slide was already checked against the approved facts
        }
      });
      await d.store.saveOutline(c.id, job.org_id, slides, fitWords({ body: removeUnapprovedStatistics(res.data.caption, ctx), hashtags: res.data.hashtags }, c.platform), writtenVersions(c.versions ?? [], res.data.versions, ctx));
      return { output: { carouselJobId: c.id }, costCredits: res.credits };
    } catch (e) {
      await d.store.fail(c.id, job.org_id, e instanceof AppError ? e.message : "The outline could not be written. Nothing was charged. Please try again.");
      throw e;
    }
  };
}

/**
 * carousel.render (no AI, no credits): branded slides rendered by the persistent headless browser into a PNG per
 * slide, a thumbnail, optionally an MP4 per slide and one PDF, stored under the brand's folder in R2.
 */
export function carouselRenderHandler(d: RenderDeps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const id = (job.input_ref as { carousel_job_id?: unknown } | null)?.carousel_job_id;
    if (typeof id !== "string") throw new AppError("VALIDATION_ERROR", "This job has no carousel.", 400);
    const c = await d.store.get(id, job.org_id);
    if (!c || c.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The carousel could not be found.", 404);
    if (c.status !== "rendering" || c.job_id !== job.id) return { output: { carouselJobId: c.id, skipped: true } };

    try {
      const parsed = carouselOutlineSchema.safeParse(c.outline);
      if (!parsed.success) throw new AppError("VALIDATION_ERROR", `The slides cannot be rendered: ${parsed.error.issues[0]?.message ?? "the outline is not valid"}.`, 400);

      const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
      const logoKey = await d.store.logoKey(job.org_id, job.brand_id);
      let logoPng: Buffer | null = null;
      if (logoKey) {
        try {
          // Re-encoded through sharp: whatever was uploaded, the page only ever sees a plain PNG.
          logoPng = await sharp(await d.objects.get(logoKey), { failOn: "error" }).resize({ width: 600, height: 240, fit: "inside", withoutEnlargement: true }).png().toBuffer();
        } catch {
          d.log.warn("brand logo could not be read; rendering without it", { job_id: job.id });
        }
      }
      const theme = carouselTheme(ctx, { logoPng, fontsDir: d.fontsDir });
      const size = CAROUSEL_SIZE[c.aspect_ratio];
      const exports = c.exports.filter((e): e is CarouselExport => e === "png" || e === "pdf" || e === "mp4");

      const rendered = await d.renderer.render({
        outline: parsed.data,
        theme,
        size,
        exports,
        onProgress: async (done, total, stage) => {
          await d.store.progress(c.id, job.org_id, { done, total, stage });
          await heartbeat({ done, total, stage });
        },
      });

      const folder = `org/${c.org_id}/brand/${c.brand_id}/carousel/${c.id}`;
      const outputs: CarouselOutputs = { slides: [] };
      for (const [idx, s] of rendered.slides.entries()) {
        const base = `${folder}/${job.id}-${idx}`;
        const entry: CarouselOutputs["slides"][number] = { idx, png_path: `${base}.png`, thumb_path: `${base}-thumb.jpg` };
        await d.objects.put(entry.png_path, s.png, "image/png");
        await d.objects.put(entry.thumb_path, await sharp(s.png).resize({ width: 400 }).jpeg({ quality: 78, mozjpeg: true }).toBuffer(), "image/jpeg");
        if (s.mp4) {
          entry.mp4_path = `${base}.mp4`;
          await d.objects.put(entry.mp4_path, s.mp4, "video/mp4");
        }
        outputs.slides.push(entry);
      }
      if (rendered.pdf) {
        outputs.pdf_path = `${folder}/${job.id}.pdf`;
        await d.objects.put(outputs.pdf_path, rendered.pdf, "application/pdf");
      }
      await d.store.finish(c.id, job.org_id, outputs);
      return { output: { carouselJobId: c.id, slides: outputs.slides.length, pdf: Boolean(outputs.pdf_path) }, costCredits: 0 };
    } catch (e) {
      const message = e instanceof AppError ? e.message : "The slides could not be rendered. Nothing was charged. Please try again.";
      if (!(e instanceof AppError)) d.log.error("carousel render failed", { job_id: job.id, error: e instanceof Error ? e.message : String(e) });
      await d.store.fail(c.id, job.org_id, message);
      throw e instanceof AppError ? e : new AppError("INTERNAL_ERROR", message, 500);
    }
  };
}
