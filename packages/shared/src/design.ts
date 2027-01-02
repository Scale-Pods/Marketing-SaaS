/**
 * Designed posts: the picture model draws the artwork only, and Growth OS sets the headline, points and logo on top,
 * so the words are always spelled right and can be changed without buying a new picture. Pure rules, no database.
 */
import { z } from "zod";

export const DESIGN_LAYOUTS = ["headline", "picture", "list"] as const;
export type DesignLayout = (typeof DESIGN_LAYOUTS)[number];
/** What is offered when a picture is made: a layout, or the artwork alone as before. */
export const DESIGN_CHOICES = [...DESIGN_LAYOUTS, "none"] as const;
export type DesignChoice = (typeof DESIGN_CHOICES)[number];

export const DESIGN_LABEL: Record<DesignChoice, { label: string; about: string }> = {
  headline: { label: "Headline first", about: "Big headline, artwork, three points." },
  picture: { label: "Picture first", about: "Large artwork with the headline under it." },
  list: { label: "Checklist", about: "Headline and a numbered list of points." },
  none: { label: "Picture only", about: "No words on the picture." },
};

/** The picture models offered with a sample of each. The first is chosen unless someone picks another. */
export const DESIGN_MODELS = [
  { id: "gpt-image-2.6-sunburst", label: "OpenAI detailed", about: "Rich, detailed artwork." },
  { id: "gemini-nano-banana-3", label: "Nano Banana 3", about: "Flatter, simpler artwork." },
  { id: "gemini-3-pro-image", label: "Google Pro", about: "Google's top model. Costs the most." },
] as const;
export const DESIGN_DEFAULT_MODEL = DESIGN_MODELS[0].id;

export const DESIGN_LIMITS = { eyebrow: 28, headline: 60, subline: 110, points: 3, point: 34, button: 34 } as const;

export interface DesignWords {
  /** A short label above the headline. */
  eyebrow: string;
  headline: string;
  /** Words of the headline shown in the brand's colour. Empty: none. */
  accent: string;
  subline: string;
  points: string[];
  /** The words on the button. Empty: no button. */
  button: string;
}

export interface PostDesign extends DesignWords {
  layout: DesignLayout;
}

export const designSchema = z
  .object({
    layout: z.enum(DESIGN_LAYOUTS),
    eyebrow: z.string().trim().max(DESIGN_LIMITS.eyebrow),
    headline: z.string().trim().min(2, "The picture needs a headline.").max(DESIGN_LIMITS.headline),
    accent: z.string().trim().max(DESIGN_LIMITS.headline),
    subline: z.string().trim().max(DESIGN_LIMITS.subline),
    points: z.array(z.string().trim().max(DESIGN_LIMITS.point)).max(DESIGN_LIMITS.points),
    button: z.string().trim().max(DESIGN_LIMITS.button),
  })
  .strict();

/** One line, clipped at a word. */
function line(v: unknown, max: number): string {
  const s = (typeof v === "string" ? v : "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  return cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max).trim();
}

/** What a model or a saved row says the words are, made safe to draw. */
export function readDesignWords(value: unknown): DesignWords {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const headline = line(v.headline, DESIGN_LIMITS.headline);
  const accent = line(v.accent, DESIGN_LIMITS.headline);
  return {
    eyebrow: line(v.eyebrow, DESIGN_LIMITS.eyebrow),
    headline,
    accent: accent && headline.includes(accent) ? accent : "",
    subline: line(v.subline, DESIGN_LIMITS.subline),
    points: (Array.isArray(v.points) ? v.points : []).map((p) => line(p, DESIGN_LIMITS.point)).filter(Boolean).slice(0, DESIGN_LIMITS.points),
    button: line(v.button, DESIGN_LIMITS.button),
  };
}

export const isDesignLayout = (v: unknown): v is DesignLayout => DESIGN_LAYOUTS.includes(v as DesignLayout);

/** A finished design has a layout and a headline. A job that only asked for a layout has no words yet. */
export function finishedDesign(value: unknown): PostDesign | null {
  const layout = (value as { layout?: unknown } | null)?.layout;
  if (!isDesignLayout(layout)) return null;
  const words = readDesignWords(value);
  return words.headline ? { layout, ...words } : null;
}
