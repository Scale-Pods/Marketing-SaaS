import { PLATFORM_LIMITS, YOUTUBE_TITLE_MAX, POSTER_LINE_MAX_WORDS, type BrandContext } from "@growth-os/shared";
import { wrapUntrusted } from "../gateway";
import { JSON_ONLY, cap, systemFor, type Prompt } from "./common";

export interface StudioBriefInput {
  topic: string;
  platform: "instagram" | "linkedin" | "facebook" | "x" | "youtube";
  postType: "single" | "carousel";
  /** Carousels only: exactly this many slides. */
  slideCount?: number | null;
  /** The chosen look. Only its name is shown to the model; its art direction is added later by code. */
  styleLabel: string;
  /** The look is made of type: write a short poster line to typeset. */
  rendersText: boolean;
  /** Where the idea came from (a trend signal, a strategy calendar item). Untrusted. */
  sourceText?: string | null;
}

export interface StudioBriefSlide {
  title: string;
  caption: string;
  subject: string;
  poster_line: string;
}

export interface StudioBrief {
  hook: string;
  body: string;
  hashtags: string[];
  cta: string;
  subject: string;
  poster_line: string;
  slides: StudioBriefSlide[];
}

const HASHTAGS: Record<StudioBriefInput["platform"], number> = { instagram: 8, linkedin: 3, facebook: 3, x: 2, youtube: 3 };

/** The subject rules (from the old "Studio Brief" workflow): a scene a photographer could shoot, nothing else. */
const SUBJECT_RULES = [
  "A subject is ONE physical, photographable scene in 1 to 3 plain sentences (at most 400 characters): concrete objects, a setting, the light, and people only as anonymous figures.",
  "A subject never contains words to show, letters, signs, screens with readable text, logos, brand or product names.",
  "A subject never names colours, art styles or mediums (no 'photo', 'illustration', 'render', 'minimalist', 'vibrant'). The look is added separately.",
];

/** Words that mean the model is asking for lettering or branding inside the image. */
const FORBIDDEN_IN_SUBJECT = /["“”]|\b(logo|logos|watermark|caption|lettering|headline|text (?:that )?(?:says|reads|reading)|the words?)\b/i;

export function buildStudioBriefPrompt(ctx: BrandContext, input: StudioBriefInput): Prompt {
  const limit = Math.min(PLATFORM_LIMITS[input.platform]?.captionMax ?? 2200, 2200);
  const tags = HASHTAGS[input.platform];
  const carousel = input.postType === "carousel";
  const slides = carousel ? Math.max(3, Math.min(8, input.slideCount ?? 5)) : 0;

  const posterRule = input.rendersText
    ? `The chosen look is made of type, so write "poster_line": the words to set in the image, at most ${POSTER_LINE_MAX_WORDS} words, no quotation marks. It may contain a number ONLY if that number appears in the approved facts.`
    : 'The chosen look carries no words, so "poster_line" is an empty string.';

  const system = systemFor(
    `You write social media posts for ${ctx.name} and a picture brief for each one.`,
    ctx,
    [
      `Write for ${input.platform}. The caption (hook + body + call to action) must fit in ${limit} characters.`,
      ...(input.platform === "youtube" ? [`The hook is the video's title on YouTube: one line of at most ${YOUTUBE_TITLE_MAX} characters.`] : []),
      `Use at most ${tags} hashtags. Prefer the brand's preferred hashtags when they fit. Hashtags start with #.`,
      "Prefer one of the brand's approved calls to action.",
      "Never use a banned word.",
      ...SUBJECT_RULES,
      posterRule,
      JSON_ONLY,
    ],
  );

  const shape = carousel
    ? `{"hook":"","body":"","hashtags":["#"],"cta":"","subject":"(scene for the cover)","poster_line":"","slides":[{"title":"","caption":"","subject":"","poster_line":""}]}  with EXACTLY ${slides} slides. Slide 1 is the cover, the last slide is the call to action. Each slide has its own subject.`
    : '{"hook":"","body":"","hashtags":["#"],"cta":"","subject":"","poster_line":"","slides":[]}';

  const user = [
    `Post type: ${carousel ? `carousel of ${slides} slides` : "single image post"}.`,
    `Look chosen by the customer: ${input.styleLabel}.`,
    `Topic:\n${wrapUntrusted("topic", cap(input.topic, 1000))}`,
    input.sourceText ? `Where the idea came from:\n${wrapUntrusted("source", cap(input.sourceText, 3000))}` : "",
    `Reply in this JSON shape: ${shape}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { system, user };
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function cleanSubject(v: unknown, what: string): string {
  const s = str(v, 600).replace(/\s+/g, " ");
  if (s.length < 15) throw new Error(`${what} is missing or too short`);
  if (FORBIDDEN_IN_SUBJECT.test(s)) throw new Error(`${what} asks for words or a logo in the picture`);
  return s;
}

/** Checks the model's answer. Throws (so the gateway retries once) when the shape or the subject rules are broken. */
export function validateStudioBrief(value: unknown, expectSlides: number): StudioBrief {
  if (!value || typeof value !== "object") throw new Error("not an object");
  const v = value as Record<string, unknown>;
  const hook = str(v.hook, 300);
  const body = str(v.body, 3000);
  if (!hook && !body) throw new Error("no caption");
  const hashtags = Array.isArray(v.hashtags)
    ? v.hashtags
        .filter((h): h is string => typeof h === "string")
        .map((h) => "#" + h.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, ""))
        .filter((h) => h.length > 1)
        .slice(0, 10)
    : [];
  const brief: StudioBrief = {
    hook,
    body,
    hashtags,
    cta: str(v.cta, 300),
    subject: cleanSubject(v.subject, "the subject"),
    poster_line: str(v.poster_line, 80),
    slides: [],
  };
  if (expectSlides > 0) {
    if (!Array.isArray(v.slides) || v.slides.length !== expectSlides) throw new Error(`expected exactly ${expectSlides} slides`);
    brief.slides = v.slides.map((raw, i) => {
      const s = (raw ?? {}) as Record<string, unknown>;
      return { title: str(s.title, 120), caption: str(s.caption, 600), subject: cleanSubject(s.subject, `slide ${i + 1}'s subject`), poster_line: str(s.poster_line, 80) };
    });
  }
  return brief;
}
