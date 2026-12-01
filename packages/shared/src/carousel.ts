/**
 * Carousel Studio rules shared by the screen, the API, the worker and the tests (safe in the browser).
 * A carousel is an OUTLINE (a list of typed slides) rendered into branded slides by the worker.
 */
import { z } from "zod";

export const CAROUSEL_RATIOS = ["4:5", "1:1"] as const;
export type CarouselRatio = (typeof CAROUSEL_RATIOS)[number];
export const CAROUSEL_SIZE: Record<CarouselRatio, { width: number; height: number }> = {
  "4:5": { width: 1080, height: 1350 },
  "1:1": { width: 1080, height: 1080 },
};

export const CAROUSEL_EXPORTS = ["png", "pdf", "mp4"] as const;
export type CarouselExport = (typeof CAROUSEL_EXPORTS)[number];
export const CAROUSEL_SLIDE_LIMITS = { min: 3, max: 10, default: 6 } as const;
/** Seconds each slide animates for in the MP4 export. */
export const SLIDE_SECONDS = { cover: 3.2, step: 3.4, stat: 3.4, cta: 3.6 } as const;
export const CAROUSEL_FPS = 30;

const line = (max: number) => z.string().trim().max(max);

const coverSlide = z.object({ type: z.literal("cover"), eyebrow: line(40).default(""), headline: line(90).min(1), subhead: line(160).default("") }).strict();
const stepSlide = z
  .object({
    type: z.literal("step"),
    label: line(24).default(""),
    heading: line(80).min(1),
    items: z.array(z.object({ heading: line(60).min(1), body: line(140).default("") }).strict()).min(1).max(3),
  })
  .strict();
const statSlide = z.object({ type: z.literal("stat"), eyebrow: line(40).default(""), value: line(16).min(1), label: line(120).min(1) }).strict();
const ctaSlide = z.object({ type: z.literal("cta"), eyebrow: line(40).default(""), headline: line(90).min(1), action: line(80).min(1) }).strict();

export const carouselSlideSchema = z.discriminatedUnion("type", [coverSlide, stepSlide, statSlide, ctaSlide]);
export type CarouselSlide = z.infer<typeof carouselSlideSchema>;

export const carouselOutlineSchema = z
  .array(carouselSlideSchema)
  .min(CAROUSEL_SLIDE_LIMITS.min)
  .max(CAROUSEL_SLIDE_LIMITS.max)
  .superRefine((slides, ctx) => {
    if (slides[0]?.type !== "cover") ctx.addIssue({ code: "custom", message: "The first slide must be the cover." });
    if (slides[slides.length - 1]?.type !== "cta") ctx.addIssue({ code: "custom", message: "The last slide must be the call to action." });
    if (slides.filter((s) => s.type === "stat").length > 1) ctx.addIssue({ code: "custom", message: "Use at most one big-number slide." });
    if (slides.slice(1, -1).some((s) => s.type === "cover" || s.type === "cta")) ctx.addIssue({ code: "custom", message: "Only the first slide is a cover and only the last is a call to action." });
    for (const s of slides) {
      const h = s.type === "cover" || s.type === "cta" ? s.headline : s.type === "step" ? s.heading : "";
      if (h.split("\n").length > 3) ctx.addIssue({ code: "custom", message: "Headlines fit on at most three lines." });
    }
  });
export type CarouselOutline = z.infer<typeof carouselOutlineSchema>;

/** Readable first problem with an outline, or null when it is fine. */
export function outlineProblem(value: unknown): string | null {
  const r = carouselOutlineSchema.safeParse(value);
  if (r.success) return null;
  const i = r.error.issues[0]!;
  const where = typeof i.path[0] === "number" ? `Slide ${i.path[0] + 1}: ` : "";
  return `${where}${i.message}`;
}

/** How long the MP4 for one slide is. */
export function slideSeconds(s: CarouselSlide): number {
  return SLIDE_SECONDS[s.type];
}
