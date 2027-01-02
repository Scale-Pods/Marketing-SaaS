/**
 * The Create screen: say what you want, pick one of three ideas, get a finished post for every platform. Shared by the
 * screen, the server and the worker. Pure rules, no database.
 */
import { z } from "zod";
import { fileTokens, type AskFileWeight } from "./ask-ai";
import { PLATFORM_LIMITS } from "./publishing";
import { platformBlock } from "./platform-versions";
import { LOOK_TEXT_MAX, MAX_VARIANTS, STUDIO_PLATFORMS, STUDIO_RATIOS, type StudioPlatformId } from "./studio";

export const CREATE_FORMATS = ["picture", "slides"] as const;
export type CreateFormat = (typeof CREATE_FORMATS)[number];
export const CREATE_FORMAT_LABEL: Record<CreateFormat, string> = { picture: "Picture", slides: "Slides" };
/** Why someone cannot make one of these. */
export const CREATE_NEEDS: Record<CreateFormat, string> = {
  picture: "Pictures need Full access to AI Studio. An admin can grant it in Team & access.",
  slides: "Slides need Full access to Carousel Studio. An admin can grant it in Team & access.",
};

/** The look of this brand, described fresh for every idea. Any other look id is one from the gallery, a saved one, or "own". */
export const BRAND_LOOK_ID = "brand";

export const CREATE_LIMITS = {
  ideas: 3,
  askChars: 2_000,
  noteChars: 500,
  /** Changes asked for on the same ideas. */
  notes: 6,
  materialChars: 3_000,
  pdfBytes: 10 * 1024 * 1024,
  pdfPages: 20,
} as const;

export interface CreateIdea {
  format: CreateFormat;
  title: string;
  /** What the post is, in a sentence or two. */
  what: string;
  /** The first line people would read. */
  opening: string;
  /** Pictures in the brand's look only: how this one looks. */
  look: string;
  /** Slides only. */
  slides: number | null;
}

export interface CreateQuestion {
  text: string;
  answers: string[];
}

export type CreateSource = "topic" | "trend" | "strategy" | "post";

/** The platforms that can take a picture or slides. */
export const CREATE_PLATFORMS: readonly StudioPlatformId[] = STUDIO_PLATFORMS.filter((p) => platformBlock(p, "picture") === null);

/** The most slides every picked platform takes. */
export function mostSlides(platforms: readonly StudioPlatformId[]): number {
  return Math.min(10, ...platforms.map((p) => PLATFORM_LIMITS[p].maxMedia));
}

export const CREATE_FEATURE: Record<CreateFormat, "studio" | "carousel_studio"> = { picture: "studio", slides: "carousel_studio" };

/** What someone may make here: pictures with Full access to AI Studio, slides with Full access to Carousel Studio. */
export const createFormats = (hasFull: (feature: "studio" | "carousel_studio") => boolean): CreateFormat[] => CREATE_FORMATS.filter((f) => hasFull(CREATE_FEATURE[f]));

/** One credit buys about this much reading with the fast model. */
const TOKENS_PER_CREDIT = 20_000;
/** What three ideas cost, in credits. Only a PDF of more than a few pages makes it more than one. */
export const ideasCredits = (file: AskFileWeight | null = null): number => Math.max(1, Math.ceil((3_000 + fileTokens(file ? [file] : [])) / TOKENS_PER_CREDIT));

/** What is happening, by the job that is running. */
export const CREATE_STEP_LABEL: Record<string, string> = {
  "create.ideas": "Thinking of three ideas",
  "studio.brief": "Writing the post",
  "studio.generate": "Making the picture",
  "carousel.outline": "Writing the slides",
  "carousel.render": "Drawing the slides",
  "studio.revise": "Changing the words",
  "carousel.revise": "Changing the words",
};

/** Something to start from, already filled in. */
export interface CreateStart {
  kind: Exclude<CreateSource, "topic">;
  id: string;
  /** What it is, such as "Next in your plan". */
  label: string;
  title: string;
  /** What goes in the box. */
  ask: string;
  platform: StudioPlatformId | null;
  brandId: string;
  /** Of a planned post. */
  strategyId?: string;
}

const uuid = z.string().uuid();

export const createAskSchema = z
  .object({
    brandId: uuid,
    ask: z.string().trim().max(CREATE_LIMITS.askChars).default(""),
    platforms: z
      .array(z.enum(STUDIO_PLATFORMS))
      .min(1, "Choose at least one platform.")
      .max(CREATE_PLATFORMS.length)
      .refine((p) => new Set(p).size === p.length, "Choose each platform once.")
      .refine((p) => p.every((x) => CREATE_PLATFORMS.includes(x)), "YouTube takes videos only. Make those in Video Studio."),
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("topic") }).strict(),
      z.object({ kind: z.literal("trend"), id: uuid }).strict(),
      z.object({ kind: z.literal("strategy"), id: uuid }).strict(),
      z.object({ kind: z.literal("post"), id: uuid }).strict(),
    ]).default({ kind: "topic" }),
    styleId: z.string().regex(/^[a-z0-9-]{1,60}$/, "Unknown look").default(BRAND_LOOK_ID),
    lookText: z.string().trim().max(LOOK_TEXT_MAX).default(""),
    file: z.object({ path: z.string().min(10).max(500), name: z.string().trim().min(1).max(200), use: z.enum(["look", "show"]).default("show") }).strict().nullable().default(null),
  })
  .strict()
  .refine((v) => v.ask !== "" || v.file?.use === "show", { message: "Say what you want to post, or add a picture or a PDF.", path: ["ask"] });
export type CreateAsk = z.input<typeof createAskSchema>;

export const createPickSchema = z
  .object({
    draftId: uuid,
    idea: z.number().int().min(0).max(CREATE_LIMITS.ideas - 1),
    model: z.string().max(80).optional(),
    /** Empty: the shape that fits the picked platforms. */
    aspectRatio: z.enum(STUDIO_RATIOS).optional(),
    variantCount: z.number().int().min(1).max(MAX_VARIANTS).default(1),
  })
  .strict();

/** Turns a typed or clicked answer into the note the next ideas are written with. */
export function answerNote(question: CreateQuestion, answer: string): string {
  return `${question.text} ${answer.trim()}`.slice(0, CREATE_LIMITS.noteChars);
}

/**
 * The words of the person themselves, so numbers in them may be used. A trend's own headline is somebody else's words,
 * even when it was put in the box for them.
 */
export function ownWords(d: { ask: string; notes: readonly string[]; material: string | null }, trend: string | null): string {
  const ask = trend ? d.ask.split(trend).join(" ") : d.ask;
  return [ask, ...d.notes, d.material ?? ""].join("\n").trim();
}
