/**
 * AI Studio rules shared by the screens, the API and the worker (safe in the browser).
 *
 * The built-in looks are code, not database rows, so their wording is versioned and reviewed in a diff.
 * A workspace can add its own looks (`style_presets` table). No look names a brand or carries brand colours:
 * the brand's own palette is added at prompt time from `brandContext`.
 */

export const STUDIO_PLATFORMS = ["instagram", "linkedin", "facebook", "x", "youtube"] as const;
export type StudioPlatformId = (typeof STUDIO_PLATFORMS)[number];

export const STUDIO_RATIOS = ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"] as const;
export type StudioRatio = (typeof STUDIO_RATIOS)[number];

/** What each platform wants, so picking a platform preselects a sensible ratio. */
export const PLATFORM_DEFAULT_RATIO: Record<StudioPlatformId, StudioRatio> = {
  instagram: "4:5",
  linkedin: "1:1",
  facebook: "1:1",
  x: "16:9",
  youtube: "16:9",
};

/** Width divided by height, for previews and cropping. */
export const RATIO_VALUE: Record<StudioRatio, number> = {
  "1:1": 1,
  "4:5": 4 / 5,
  "9:16": 9 / 16,
  "16:9": 16 / 9,
  "3:2": 3 / 2,
  "2:3": 2 / 3,
};

export const MAX_VARIANTS = 4;
export const CAROUSEL_SLIDES = { min: 3, max: 8, default: 5 } as const;
/** A poster line (typeset looks) is short so the model can actually spell it. */
export const POSTER_LINE_MAX_WORDS = 6;

export interface StudioStyle {
  id: string;
  label: string;
  /** "When would I pick this", shown under the tile. */
  bestFor: string;
  /** Art direction appended to the subject: medium, light, composition. Never a subject and never a brand. */
  direction: string;
  /** What the image model must avoid. */
  avoid: string;
  defaultRatio: StudioRatio;
  /** The words ARE the artwork (posters, quote cards, data cards): a short poster line is typeset into the image. */
  rendersText: boolean;
  /** Preview shipped with the app (public/studio-styles). Null until one is made. */
  thumbnail: string | null;
  /** False when the look has colours of its own, so the brand's are not added. */
  brandColours?: boolean;
}

/** A look in the person's own words (or left to us, or taken from a picture) instead of one from the gallery. */
export const OWN_LOOK_ID = "own";
export const LOOK_TEXT_MAX = 600;

/** What a studio job keeps about such a look: what was typed, and the art direction the AI made of it. */
export interface OwnLook {
  text?: string;
  direction?: string;
  avoid?: string;
  renders_text?: boolean;
  brand_colours?: boolean;
}

/** With only an example picture to go by, there is nothing to put into words. */
const PICTURE_LOOK = { direction: "Use the same medium, lighting, colours and way of framing as the attached example picture.", avoid: "clip-art" };

/** That look in the same shape as a built-in one. Null until there is something to go by. */
export function ownLookStyle(look: OwnLook, hasPicture: boolean): StudioStyle | null {
  const direction = look.direction?.trim();
  if (!direction && !hasPicture) return null;
  return {
    id: OWN_LOOK_ID,
    label: "Your own look",
    bestFor: "",
    direction: direction || PICTURE_LOOK.direction,
    avoid: look.avoid?.trim() || PICTURE_LOOK.avoid,
    defaultRatio: "1:1",
    rendersText: look.renders_text === true,
    thumbnail: null,
    brandColours: direction ? look.brand_colours !== false : false,
  };
}

export const STUDIO_STYLES: readonly StudioStyle[] = [
  {
    id: "editorial-photo",
    label: "Editorial photo",
    bestFor: "Credible, human, business-press feel",
    direction: "Editorial photography, full-frame camera, 35mm lens, shallow depth of field, natural window light with soft falloff, muted desaturated grade, real materials and real textures, generous negative space in the upper third.",
    avoid: "illustration, cartoon, 3D render, clip-art, stock-photo smiling, text, logos, watermarks",
    defaultRatio: "4:5",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "cinematic-portrait",
    label: "Cinematic portrait",
    bestFor: "Founder-led or personal-voice posts",
    direction: "Cinematic portrait, 85mm lens, tight key light with deep falloff into shadow, warm-and-cool colour grade, film grain, subject off-centre with clean space beside them.",
    avoid: "flat lighting, illustration, cartoon, clip-art, text, logos, distorted hands or faces",
    defaultRatio: "4:5",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "typographic-poster",
    label: "Bold typographic poster",
    bestFor: "One sharp statement that must be read fast",
    direction: "A Swiss-style typographic poster where the lettering IS the artwork and fills most of the frame. Heavy geometric sans-serif, tight tracking, ranged left on a strict grid, broken across two or three lines with extreme scale contrast between the key word and the rest. Flat colour fields, generous margins, print-quality flatness, no imagery behind the type beyond a simple shape or rule.",
    avoid: "photography, 3D, gradients, drop shadows, decorative or script fonts, extra words beyond the ones specified, gibberish lettering, clutter",
    defaultRatio: "1:1",
    rendersText: true,
    thumbnail: null,
  },
  {
    id: "data-card",
    label: "Data card",
    bestFor: "Leading with one real, approved figure",
    direction: "Clean data-visualisation card built around the specified words set very large, with thin precise chart geometry supporting them, generous whitespace, subtle 1px rules, dashboard-grade restraint, flat vector rendering.",
    avoid: "photography, 3D, skeuomorphism, dense fake dashboards, small unreadable labels, any number or word not specified, paragraphs of text, gibberish lettering, clip-art",
    defaultRatio: "1:1",
    rendersText: true,
    thumbnail: null,
  },
  {
    id: "isometric-3d",
    label: "3D isometric",
    bestFor: "Showing a system or workflow",
    direction: "Isometric 3D render, soft studio lighting, matte clay materials with a single glossy accent, shallow ambient occlusion, objects arranged on a clean plane, generous space above.",
    avoid: "photorealism, harsh specular highlights, cluttered scene, text, logos",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "neon-tech",
    label: "Neon gradient tech",
    bestFor: "Product and automation energy",
    direction: "Dark technical composition, volumetric glow, thin luminous line-work over a deep base colour, controlled bloom, crisp high-contrast edges, one focal light source.",
    avoid: "washed-out haze, fog covering the frame, low contrast, cartoon figures, clip-art, text",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "paper-collage",
    label: "Paper collage",
    bestFor: "Standing out in a feed of flat graphics",
    direction: "Cut-paper collage, layered matte stock with visible torn edges and real drop shadows, tactile grain, analogue imperfection, bold simple shapes.",
    avoid: "digital gradients, glossy 3D, photography, text, busy layering",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "ui-mockup",
    label: "Product UI mockup",
    bestFor: "Showing software in use",
    direction: "Modern dark-mode dashboard interface on a floating device, crisp interface geometry, believable spacing and hierarchy, soft rim light, slight perspective, clean backdrop.",
    avoid: "gibberish dense text, unreadable fake labels, cluttered charts, photography of offices, clip-art, logos",
    defaultRatio: "16:9",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "whiteboard-diagram",
    label: "Whiteboard diagram",
    bestFor: "Explaining a concept simply",
    direction: "Hand-drawn explanatory diagram, confident marker strokes, boxes and arrows, deliberate imperfection, plenty of breathing room, two-colour discipline.",
    avoid: "childish doodles, cartoon characters, stick figures, clip-art, dense text, photography",
    defaultRatio: "16:9",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "gradient-mesh",
    label: "Gradient mesh",
    bestFor: "A backdrop when the caption carries the message",
    direction: "Abstract gradient mesh, smooth colour transitions, soft organic forms, fine noise texture, no focal subject, deliberately calm and text-safe across the whole frame.",
    avoid: "subjects, figures, objects, text, logos, harsh banding",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "split-before-after",
    label: "Split before / after",
    bestFor: "Contrast: the old way against the new way",
    direction: "Split composition, hard vertical divide, visually distinct treatment either side: cluttered and desaturated on the left, ordered and accented on the right, symmetrical framing.",
    avoid: "text labels, arrows, clip-art, cartoon figures, uneven or tilted divide",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "flat-vector",
    label: "Flat vector",
    bestFor: "Clean explanatory illustration",
    direction: "Sophisticated flat vector illustration, confident geometric shapes, limited palette, deliberate asymmetric composition, no outlines, generous negative space, editorial-illustration quality.",
    avoid: "clip-art, generic blob people, thin outline icons, text",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "macro-texture",
    label: "Macro texture",
    bestFor: "Abstract, premium, pattern-breaking",
    direction: "Extreme macro photography, razor-thin depth of field, dramatic raking light, rich material detail filling the frame, abstract and unplaceable.",
    avoid: "recognisable objects, people, illustration, 3D render, text",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "risograph",
    label: "Risograph print",
    bestFor: "Warm, editorial, human",
    direction: "Risograph print aesthetic, two-colour spot inks with visible misregistration, coarse halftone dot texture, matte uncoated paper, bold simplified forms.",
    avoid: "photorealism, smooth gradients, 3D render, more than three colours, text",
    defaultRatio: "1:1",
    rendersText: false,
    thumbnail: null,
  },
  {
    id: "quote-card",
    label: "Minimal quote card",
    bestFor: "A line worth framing",
    direction: "An extremely minimal quote card: the specified words set small-to-medium in a refined sans-serif, centred in a vast empty field with gallery-like margins, one thin rule or small graphic mark as the only other element. Flat matte finish.",
    avoid: "busy detail, photography, 3D, multiple focal points, decorative script, extra words beyond the ones specified, gibberish lettering",
    defaultRatio: "1:1",
    rendersText: true,
    thumbnail: null,
  },
];

export function getStudioStyle(id: string | null | undefined): StudioStyle | null {
  if (!id) return null;
  return STUDIO_STYLES.find((s) => s.id === id) ?? null;
}

/** A workspace's own look (from `style_presets`) in the same shape as a built-in one. */
export function styleFromPreset(p: { style_key: string; label: string; direction: string; avoid: string; default_ratio: string; renders_text: boolean; brand_colours?: boolean }): StudioStyle {
  return {
    id: p.style_key,
    label: p.label,
    bestFor: "Your workspace look",
    direction: p.direction,
    avoid: p.avoid,
    defaultRatio: (STUDIO_RATIOS as readonly string[]).includes(p.default_ratio) ? (p.default_ratio as StudioRatio) : "1:1",
    rendersText: p.renders_text,
    thumbnail: null,
    brandColours: p.brand_colours !== false,
  };
}

export interface PaletteColors {
  primary: string;
  secondary: string;
  background: string;
}

const HEX = /^#[0-9a-f]{3,8}$/i;

/** The brand's palette as art direction. Only valid hex codes are used, so brand data cannot inject prompt text. */
export function paletteLine(c: PaletteColors): string {
  const ok = (v: string) => (HEX.test(v.trim()) ? v.trim() : null);
  const base = ok(c.background);
  const primary = ok(c.primary);
  const secondary = ok(c.secondary);
  const parts = [base && `${base} as the base`, primary && `${primary} as the main accent`, secondary && `${secondary} used sparingly as a second accent`].filter(Boolean);
  return parts.length ? `Palette: ${parts.join(", ")}.` : "";
}

/** Clean a poster line: one line, no quotes, at most POSTER_LINE_MAX_WORDS words. */
export function cleanPosterLine(text: string | null | undefined): string {
  const words = (text ?? "").replace(/["“”«»]/g, "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  return words.slice(0, POSTER_LINE_MAX_WORDS).join(" ");
}

/**
 * The final image prompt. The model only writes the SUBJECT (a physical, photographable scene). The look's art
 * direction, the brand palette and the text rule are added here by code, so they cannot be paraphrased away.
 */
export function buildImagePrompt(a: {
  subject: string;
  style: StudioStyle;
  colors: PaletteColors;
  posterLine?: string | null;
  /** A picture goes along with the prompt: an example of the look, or the thing to show. */
  reference?: "look" | "show" | null;
  /** The picture is also cut to another shape. */
  willBeCut?: boolean;
  /** Words are set around the artwork afterwards. */
  forDesign?: boolean;
}): string {
  const subject = [
    a.subject.replace(/\s+/g, " ").trim(),
    a.reference === "show" && "Show the item from the attached picture as it is: the same shape, colours, material and details. Everything around it is new.",
    a.reference === "look" && "The attached picture is an example of the look only: never copy its subject, people, words or logos.",
    a.willBeCut && "Keep everything that matters near the middle, with calm space along every edge.",
    a.forDesign && "One clear focal subject, complete and not touching the edges, on a simple, even, uncluttered background.",
  ]
    .filter(Boolean)
    .join(" ");
  const palette = a.style.brandColours === false ? "" : paletteLine(a.colors);
  if (a.style.rendersText) {
    const line = cleanPosterLine(a.posterLine);
    const words = line
      ? `Set exactly these words and no others, spelled exactly: "${line}".`
      : "Use no words at all; let shapes carry the idea.";
    return [subject, a.style.direction, words, palette, `Avoid: ${a.style.avoid}.`].filter(Boolean).join(" ");
  }
  // what is printed on the item itself belongs to it
  const added = a.reference === "show" ? "added " : "";
  return [subject, a.style.direction, palette, `Avoid: ${a.style.avoid}, any ${added}lettering or words, ${added}logos, watermarks.`].filter(Boolean).join(" ");
}
