import { carouselOutlineSchema, type BrandContext, type CarouselOutline, type CarouselSlide, type StudioPlatformId } from "@growth-os/shared";
import { wrapUntrusted } from "../gateway";
import { JSON_ONLY, cap, languageShape, requestPart, requestRule, sameLanguageRule, systemFor, type Prompt } from "./common";
import { isApprovedNumber } from "./facts";
import { readHashtags, readVersions, versionRules, versionShapeJson, type VersionWords } from "./versions";

export interface CarouselOutlineInput {
  topic: string;
  platform: string;
  /** The other platforms its text is also written for. */
  also?: readonly StudioPlatformId[];
  slideCount: number;
  /** Where the idea came from (trend signal, strategy calendar item). Untrusted. */
  sourceText?: string | null;
  /** What the customer asked for, and the idea they picked. Untrusted. */
  request?: string | null;
}

export function buildCarouselOutlinePrompt(ctx: BrandContext, input: CarouselOutlineInput): Prompt {
  const n = Math.max(3, Math.min(10, input.slideCount));
  const hasFacts = ctx.facts.length > 0;
  const system = systemFor(`You plan swipeable carousel posts for ${ctx.name}.`, ctx, [
    `Write exactly ${n} slides. Slide 1 is a "cover" that stops the scroll. The last slide is a "cta". The ones between are "step" slides, plus at most one "stat" slide.`,
    hasFacts
      ? `Use a "stat" slide ONLY for a number that appears word for word in the approved facts${input.request ? " or in the customer's own request" : ""}. Otherwise do not use a stat slide.`
      : `There are no approved facts, so do not use a "stat" slide.${input.request ? " Only a number from the customer's own request may be on one." : ""}`,
    "One idea per slide. Short, plain words. Headlines at most 3 short lines, separated with \\n.",
    "A step slide has 1 to 3 items, each with a short heading and one line of body text.",
    "The call to action uses one of the brand's approved calls to action when one fits.",
    "Never use a banned word. Never name a competitor.",
    'Also write "caption": the post text that goes with the carousel (2 to 4 short sentences that invite a swipe), and "hashtags": up to 5, each starting with #.',
    ...requestRule(input.request),
    ...(input.request ? ['The small words on a slide are read too: write "eyebrow", "label" (such as "STEP 1") and "action" in that same language and letters, never left in English.'] : []),
    ...versionRules(input.also ?? [], "text"),
    ...sameLanguageRule(input.request, input.also ?? []),
    JSON_ONLY,
  ]);
  const shape =
    `{${languageShape(input.request)}` + '"caption":"","hashtags":["#"],"slides":[{"type":"cover","eyebrow":"","headline":"","subhead":""},{"type":"step","label":"STEP 1","heading":"","items":[{"heading":"","body":""}]},{"type":"stat","eyebrow":"","value":"","label":""},{"type":"cta","eyebrow":"","headline":"","action":""}]' + `${versionShapeJson(input.also ?? [], "text")}}`;
  const user = [
    `Platform: ${input.platform}.`,
    `Topic:\n${wrapUntrusted("topic", cap(input.topic, 1000))}`,
    requestPart(input.request),
    input.sourceText ? `Where the idea came from:\n${wrapUntrusted("source", cap(input.sourceText, 3000))}` : "",
    `Reply in this JSON shape (the types shown are examples; use exactly ${n} slides): ${shape}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

/** A stat slide whose number is not in an approved fact becomes a plain step slide (nothing invented survives). */
function guardStat(s: CarouselSlide, ctx: BrandContext): CarouselSlide {
  if (s.type !== "stat" || !ctx.onlyCiteApprovedFacts) return s;
  if (isApprovedNumber(s.value, ctx)) return s;
  return { type: "step", label: s.eyebrow, heading: s.label, items: [{ heading: s.label.slice(0, 60), body: "" }] };
}

export interface CarouselDraft {
  slides: CarouselOutline;
  caption: string;
  hashtags: string[];
  versions: VersionWords;
}

/** Check the model's outline. Throws (the gateway then retries once) when the shape or the slide count is wrong. */
export function validateCarouselOutline(value: unknown, slideCount: number, ctx: BrandContext, also: readonly StudioPlatformId[] = []): CarouselDraft {
  const v = (value ?? {}) as { slides?: unknown; caption?: unknown; hashtags?: unknown; versions?: unknown };
  if (!Array.isArray(v.slides) || v.slides.length !== slideCount) throw new Error(`expected exactly ${slideCount} slides`);
  const parsed = carouselOutlineSchema.safeParse(v.slides);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "invalid outline");
  return {
    slides: parsed.data.map((s) => guardStat(s, ctx)),
    caption: typeof v.caption === "string" ? v.caption.trim().slice(0, 2200) : "",
    hashtags: readHashtags(v.hashtags, 5),
    versions: readVersions(v.versions, also, "text"),
  };
}
