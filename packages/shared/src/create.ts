/**
 * The Create screen: say what you want, pick one of three ideas, get a finished post for every platform. Shared by the
 * screen, the server and the worker. Pure rules, no database.
 */
import { z } from "zod";
import { fileTokens, type AskFileWeight } from "./ask-ai";
import { DESIGN_CHOICES } from "./design";
import { CREATE_AGENT_IDS } from "./create-chat";
import { PLATFORM_LIMITS } from "./publishing";
import { platformBlock } from "./platform-versions";
import { LOOK_TEXT_MAX, MAX_VARIANTS, STUDIO_PLATFORMS, STUDIO_RATIOS, type StudioPlatformId } from "./studio";

/** "video": filmed scenes (AI footage, paid by the second). "motion": slides that move, drawn free. */
export const CREATE_FORMATS = ["picture", "slides", "video", "motion"] as const;
export type CreateFormat = (typeof CREATE_FORMATS)[number];
export const CREATE_FORMAT_LABEL: Record<CreateFormat, string> = { picture: "Picture", slides: "Slides", video: "Video · filmed scenes", motion: "Video · moving slides" };
/** Why someone cannot make one of these. */
export const CREATE_NEEDS: Record<CreateFormat, string> = {
  picture: "Pictures need Full access to AI Studio. An admin can grant it in Team & access.",
  slides: "Slides need Full access to Carousel Studio. An admin can grant it in Team & access.",
  video: "Videos need Full access to Video Studio. An admin can grant it in Team & access.",
  motion: "Moving slides need Full access to Video Studio and Carousel Studio. An admin can grant it in Team & access.",
};
export const isVideoFormat = (f: CreateFormat): boolean => f === "video" || f === "motion";

/** A video is asked for in words: the "Make it a video" tick then turns on by itself, and can be turned off. */
export const wantsVideo = (text: string): boolean => /\b(?:videos?|reels?|youtube shorts|film clip)\b|वीडियो|व्हिडिओ|रील/i.test(text);

/** A filmed video as offered: short, upright, with a voice. Each is changed under "More settings". */
export const CREATE_VIDEO = { scenes: 3, minScenes: 2, maxScenes: 4, seconds: 4, ratio: "9:16", ratios: ["9:16", "16:9"] } as const;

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
  /** Filmed videos only: which of the video kinds it is. */
  videoType?: string;
  title: string;
  /** What the post is, in a sentence or two. */
  what: string;
  /** The first line people would read. */
  opening: string;
  /** Pictures in the brand's look only: how this one looks. */
  look: string;
  /** Slides and moving slides only. */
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

export type CreateFeature = "studio" | "carousel_studio" | "video_studio";
export const CREATE_FEATURES: Record<CreateFormat, readonly CreateFeature[]> = { picture: ["studio"], slides: ["carousel_studio"], video: ["video_studio"], motion: ["video_studio", "carousel_studio"] };

/** What someone may make here: Full access to each studio the format is made in. */
export const createFormats = (hasFull: (feature: CreateFeature) => boolean): CreateFormat[] => CREATE_FORMATS.filter((f) => CREATE_FEATURES[f].every(hasFull));

/** The formats to suggest for one request: videos when a video is asked for, otherwise pictures and slides. */
export const askFormats = (mine: readonly CreateFormat[], video: boolean): CreateFormat[] => mine.filter((f) => isVideoFormat(f) === video);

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
  "video.storyboard": "Writing the scenes",
  "video.motion": "Making the video",
  "video.generate": "Filming the scenes",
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
      .max(STUDIO_PLATFORMS.length)
      .refine((p) => new Set(p).size === p.length, "Choose each platform once."),
    /** Suggest videos instead of pictures and slides. */
    video: z.boolean().default(false),
    /** Who is being talked to, what they should be good at, and which AI writes. */
    agent: z.enum(CREATE_AGENT_IDS).optional(),
    skill: z.string().regex(/^[a-z]{1,30}$/).nullable().default(null),
    ai: z.enum(["fast", "claude", "gemini", "openai"]).default("fast"),
    /** A post of this conversation, when this request continues it. */
    thread: z.string().uuid().optional(),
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
  .refine((v) => v.ask !== "" || v.file?.use === "show", { message: "Say what you want to post, or add a picture or a PDF.", path: ["ask"] })
  .refine((v) => v.video || v.platforms.every((p) => CREATE_PLATFORMS.includes(p)), { message: "YouTube takes videos only. Tick “Make it a video” to include it.", path: ["platforms"] });
export type CreateAsk = z.input<typeof createAskSchema>;

export const createPickSchema = z
  .object({
    draftId: uuid,
    idea: z.number().int().min(0).max(CREATE_LIMITS.ideas - 1),
    model: z.string().max(80).optional(),
    /** Pictures only: the layout the headline and logo are set in. Left out or "none": the artwork alone. */
    design: z.enum(DESIGN_CHOICES).default("none"),
    /** Empty: the shape that fits the picked platforms. */
    aspectRatio: z.enum(STUDIO_RATIOS).optional(),
    variantCount: z.number().int().min(1).max(MAX_VARIANTS).default(1),
    /** Filmed videos only. */
    scenes: z.number().int().min(CREATE_VIDEO.minScenes).max(CREATE_VIDEO.maxScenes).default(CREATE_VIDEO.scenes),
    /** Videos: a voice reading the words. Left out: filmed videos have one, moving slides do not. */
    voiceover: z.boolean().optional(),
    music: z.boolean().default(false),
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
