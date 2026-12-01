import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrandContext } from "@growth-os/shared";

/**
 * Fonts the renderer may use. Only fonts shipped in assets/fonts (OFL or Apache licensed) are allowed, so a render
 * never fetches anything from the network. A brand font outside this list falls back to the default.
 */
export const CURATED_FONTS: Record<string, { files: Record<number, string> }> = {
  Inter: { files: { 400: "Inter-Regular.woff2", 500: "Inter-Medium.woff2", 600: "Inter-SemiBold.woff2", 700: "Inter-Bold.woff2" } },
};
export const DEFAULT_FONT = "Inter";

/** Neutral colours used when a brand has none (or an invalid one). Never another brand's colours. */
const NEUTRAL = { accent: "#3B82F6", background: "#0B0F17", text: "#F5F7FB" };

export interface CarouselTheme {
  accent: string;
  background: string;
  /** Text colour that reads on the background. */
  text: string;
  /** Text colour that reads on the accent (buttons, chips). */
  onAccent: string;
  dark: boolean;
  font: string;
  /** @font-face rules with the font files inlined. */
  fontCss: string;
  /** PNG data URI of the brand's logo, or null. */
  logo: string | null;
  /** A social handle for the footer, e.g. "@northwind". */
  handle: string | null;
  brandName: string;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function hex(v: string | undefined | null, fallback: string): string {
  return v && HEX.test(v.trim()) ? v.trim() : fallback;
}

function rgb(h: string): [number, number, number] {
  let s = h.replace("#", "");
  if (s.length === 3) s = s.split("").map((c) => c + c).join("");
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

/** Relative luminance (WCAG), 0 = black, 1 = white. */
export function luminance(h: string): number {
  const [r, g, b] = rgb(h).map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

function readableOn(bg: string): string {
  return contrast("#0A0D14", bg) >= contrast("#F5F7FB", bg) ? "#0A0D14" : "#F5F7FB";
}

let fontCache: Map<string, string> | null = null;

function fontCss(font: string, fontsDir: string): string {
  fontCache ??= new Map();
  const hit = fontCache.get(font);
  if (hit) return hit;
  const def = CURATED_FONTS[font] ?? CURATED_FONTS[DEFAULT_FONT]!;
  const css = Object.entries(def.files)
    .map(([weight, file]) => {
      const b64 = readFileSync(join(fontsDir, file)).toString("base64");
      return `@font-face{font-family:'${font}';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:${weight};font-style:normal;font-display:block;}`;
    })
    .join("\n");
  fontCache.set(font, css);
  return css;
}

/** The handle to show: Instagram first, then LinkedIn, X, Facebook. Only safe characters. */
function pickHandle(handles: Record<string, string>): string | null {
  for (const k of ["instagram", "linkedin", "x", "twitter", "facebook"]) {
    const raw = (handles?.[k] ?? "").trim().replace(/^https?:\/\/[^/]+\//i, "").replace(/^@/, "");
    if (/^[A-Za-z0-9._-]{1,40}$/.test(raw)) return `@${raw}`;
  }
  return null;
}

/**
 * The brand's look for a carousel, from brandContext only. Colours are checked as hex, fonts against the curated
 * list, and the logo arrives as PNG bytes already re-encoded by the worker, so brand data can never inject markup.
 */
export function carouselTheme(ctx: BrandContext, opts: { logoPng?: Buffer | null; fontsDir: string }): CarouselTheme {
  const background = hex(ctx.colors.background, NEUTRAL.background);
  let accent = hex(ctx.colors.primary, NEUTRAL.accent);
  // An accent that disappears into the background is swapped for the secondary colour (or the neutral one).
  if (contrast(accent, background) < 1.6) accent = hex(ctx.colors.secondary, NEUTRAL.accent);
  if (contrast(accent, background) < 1.6) accent = readableOn(background) === "#0A0D14" ? "#1D4ED8" : "#60A5FA";
  const font = CURATED_FONTS[ctx.fonts.heading] ? ctx.fonts.heading : CURATED_FONTS[ctx.fonts.body] ? ctx.fonts.body : DEFAULT_FONT;
  return {
    accent,
    background,
    text: readableOn(background),
    onAccent: readableOn(accent),
    dark: luminance(background) < 0.4,
    font,
    fontCss: fontCss(font, opts.fontsDir),
    logo: opts.logoPng ? `data:image/png;base64,${opts.logoPng.toString("base64")}` : null,
    handle: pickHandle(ctx.handles ?? {}),
    brandName: ctx.name,
  };
}
